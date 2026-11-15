import React from 'react';

export interface ArchitecturalVectorDioramaProps {
  className?: string;
  style?: React.CSSProperties;
}

const COLUMN_AXES: Array<{ id: string; x: number; spanLabel?: string }> = [
  { id: 'A', x: 118, spanLabel: '3000' },
  { id: 'B', x: 158, spanLabel: '6000' },
  { id: 'C', x: 238, spanLabel: '6000' },
  { id: 'D', x: 318, spanLabel: '4500' },
  { id: 'E', x: 378, spanLabel: '6000' },
  { id: 'F', x: 458, spanLabel: '6000' },
  { id: 'G', x: 538, spanLabel: '6000' },
  { id: 'H', x: 618 },
];

const HORIZONTAL_BAYS = ['1', '2', '3', '4', '5', '6', '7', '8'];
const VERTICAL_BAYS = ['A', 'B', 'C', 'D', 'E', 'F'];

const FLOOR_ELEVATIONS: Array<{ y: number; label: string }> = [
  { y: 296, label: 'EL. +10.80' },
  { y: 336, label: 'EL. +7.20' },
  { y: 376, label: 'EL. +3.60' },
  { y: 416, label: 'EL. ±0.00' },
];

function buildStairFlightPath(
  xStart: number,
  yStart: number,
  xEnd: number,
  yEnd: number,
  steps: number
): string {
  const dx = (xEnd - xStart) / steps;
  const dy = (yEnd - yStart) / steps;
  const pts: string[] = [`M ${xStart} ${yStart}`];
  for (let i = 0; i < steps; i++) {
    const xCur = xStart + i * dx;
    const yCur = yStart + i * dy;
    pts.push(`L ${xCur} ${yCur + dy} L ${xCur + dx} ${yCur + dy}`);
  }
  return pts.join(' ');
}

/**
 * ArchitecturalVectorDiorama - Full-Bleed Architectural & Civil CAD Blueprint Sheet
 *
 * Edge-to-edge monoline CAD drawing sheet (800x680, xMidYMid slice) on Seal Blue pastel:
 * - Base layer: 20px/100px millimeter technical grid, coordinate frame (A-F, 1-8), scale ruler
 * - Top zone: Steel Warren Truss river bridge, S-C-S highway horizontal alignment, Sun-Path protractor
 * - Middle zone: Composite Joglo & multi-storey architectural section/elevation with column axes A-H & floor elevations
 * - Bottom zone: Reinforced concrete footplate/pile cap, road pavement cross-section & U-Ditch, urban block plan & title block
 * - Mandatory Pastel Palette: Seal Blue (#D3EFFA / rgba(211,239,250,0.35)), Navy Blue (#0A2E5B), Crimson Pink (#FC8296)
 */
export const ArchitecturalVectorDiorama: React.FC<ArchitecturalVectorDioramaProps> = ({
  className = '',
  style = {},
}) => {
  const monoFont = "'JetBrains Mono', monospace";
  const sansFont = "'Plus Jakarta Sans', sans-serif";

  // Steel Warren Truss Bridge geometry (x: 112..332, 6 bays @ 36.67)
  const bridgeX0 = 112;
  const bridgeBayW = 220 / 6;
  const bridgeTopY = 74;
  const bridgeDeckY = 122;
  const bridgeNodesBottom = Array.from({ length: 7 }, (_, i) => bridgeX0 + i * bridgeBayW);
  const bridgeNodesTop = Array.from({ length: 6 }, (_, i) => bridgeX0 + (i + 0.5) * bridgeBayW);

  // Modern wing steel roof truss (x: 318..618, center 468, 8 bays)
  const trussX0 = 318;
  const trussX1 = 618;
  const trussSpan = trussX1 - trussX0;
  const trussBayCount = 8;
  const trussBayW = trussSpan / trussBayCount;
  const trussEaveY = 296;
  const trussPeakY = 262;
  const trussBotNodes = Array.from({ length: trussBayCount + 1 }, (_, i) => trussX0 + i * trussBayW);

  // Louver fin columns in modern bays
  const leftLouvers = Array.from({ length: 6 }, (_, i) => 328 + i * 8);
  const rightLouversUpper = Array.from({ length: 7 }, (_, i) => 552 + i * 9);
  const rightLouversLower = Array.from({ length: 6 }, (_, i) => 470 + i * 9);

  // Millimeter ruler ticks along top inner frame (x: 82..718)
  const rulerTicksX = Array.from({ length: 160 }, (_, i) => 82 + i * 4).filter((x) => x <= 718);
  const rulerTicksY = Array.from({ length: 126 }, (_, i) => 28 + i * 5).filter((y) => y <= 652);

  return (
    <div
      className={`relative w-full h-full flex items-center justify-center overflow-hidden select-none ${className}`}
      style={{
        background: 'rgba(211, 239, 250, 0.35)',
        ...style,
      }}
    >
      <svg
        viewBox="0 0 800 680"
        width="100%"
        height="100%"
        preserveAspectRatio="xMidYMid slice"
        fill="none"
        xmlns="http://www.w3.org/2000/svg"
        aria-label="Lembar Gambar Kerja Arsitektur dan Teknik Sipil Arscity"
      >
          <defs>
            <pattern id="cadGridMinor" width="20" height="20" patternUnits="userSpaceOnUse">
              <path d="M 20 0 L 0 0 0 20" fill="none" stroke="rgba(10, 46, 91, 0.08)" strokeWidth="0.6" />
            </pattern>
            <pattern id="cadGridMajor" width="100" height="100" patternUnits="userSpaceOnUse">
              <rect width="100" height="100" fill="url(#cadGridMinor)" />
              <path d="M 100 0 L 0 0 0 100" fill="none" stroke="rgba(10, 46, 91, 0.14)" strokeWidth="0.9" />
            </pattern>
            <pattern id="earthHatch" width="8" height="8" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
              <line x1="0" y1="0" x2="0" y2="8" stroke="rgba(10, 46, 91, 0.20)" strokeWidth="0.7" />
            </pattern>
            <pattern id="concreteHatch" width="10" height="10" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
              <line x1="0" y1="0" x2="0" y2="10" stroke="rgba(10, 46, 91, 0.16)" strokeWidth="0.7" />
              <circle cx="5" cy="5" r="0.6" fill="rgba(10, 46, 91, 0.22)" />
            </pattern>
            <pattern id="pavementGranularHatch" width="7" height="7" patternUnits="userSpaceOnUse">
              <circle cx="2" cy="2" r="0.65" fill="rgba(10, 46, 91, 0.25)" />
              <circle cx="5.5" cy="5" r="0.55" fill="rgba(10, 46, 91, 0.20)" />
            </pattern>
          </defs>

          {/* ================================================================
            1. LAPIS DASAR: FULL-BLEED CAD GRID, RULER & COORDINATE BORDER
            ================================================================ */}
          <rect x="0" y="0" width="800" height="680" fill="#D3EFFA" fillOpacity="0.22" />
          <rect x="0" y="0" width="800" height="680" fill="url(#cadGridMajor)" />

          {/* Garis Ekstensi Topografi & Sumbu Margin Luar (0..66 & 734..800) */}
          <g stroke="rgba(10, 46, 91, 0.16)" strokeWidth="0.8" fill="none">
            <path d="M 0 124 L 66 124 M 0 152 L 66 152 M 0 416 L 66 416 M 0 448 L 66 448 M 0 518 L 66 518" strokeDasharray="6 3" />
            <path d="M 734 124 L 800 124 M 734 206 L 800 206 M 734 416 L 800 416 M 734 448 L 800 448 M 734 580 L 800 580" strokeDasharray="6 3" />
            <path d="M 0 88 Q 34 78, 66 96 M 0 108 Q 38 98, 66 114 M 0 310 Q 32 332, 66 318 M 0 564 Q 30 584, 66 572" />
            <path d="M 734 86 Q 768 104, 800 92 M 734 282 Q 765 268, 800 288 M 734 484 Q 770 498, 800 478" />
            <line x1="33" y1="0" x2="33" y2="680" strokeDasharray="10 4 2 4" />
            <line x1="767" y1="0" x2="767" y2="680" strokeDasharray="10 4 2 4" />
          </g>

          {/* Bingkai Gambar Kerja CAD Utama & Koordinat Tepi (A-F, 1-8) */}
          <g stroke="rgba(10, 46, 91, 0.28)" strokeWidth="1.2" fill="none">
            <rect x="66" y="14" width="668" height="652" />
            <rect x="82" y="28" width="636" height="624" />
            {/* Corner Cut Registration Marks */}
            <line x1="6" y1="6" x2="794" y2="6" strokeOpacity="0.16" strokeWidth="0.8" />
            <line x1="6" y1="674" x2="794" y2="674" strokeOpacity="0.16" strokeWidth="0.8" />
            <line x1="6" y1="6" x2="6" y2="674" strokeOpacity="0.16" strokeWidth="0.8" />
            <line x1="794" y1="6" x2="794" y2="674" strokeOpacity="0.16" strokeWidth="0.8" />
          </g>

          {/* Penggaris Skala Milimeter Tepi Atas & Kiri */}
          <g stroke="rgba(10, 46, 91, 0.24)" strokeWidth="0.7">
            {rulerTicksX.map((rx, idx) => (
              <line
                key={`rx-${rx}`}
                x1={rx}
                y1={28}
                x2={rx}
                y2={idx % 5 === 0 ? 33 : 30.5}
              />
            ))}
            {rulerTicksY.map((ry, idx) => (
              <line
                key={`ry-${ry}`}
                x1={82}
                y1={ry}
                x2={idx % 5 === 0 ? 87 : 84.5}
                y2={ry}
              />
            ))}
          </g>

          {/* Penanda Koordinat Tepi Horizontal (1..8) */}
          <g fontFamily={monoFont} fontSize="7" fontWeight="600" fill="rgba(10, 46, 91, 0.55)" textAnchor="middle">
            {HORIZONTAL_BAYS.map((num, i) => {
              const xLeft = 82 + i * 79.5;
              const xMid = xLeft + 39.75;
              return (
                <g key={`col-idx-${num}`}>
                  {i > 0 && (
                    <>
                      <line x1={xLeft} y1="14" x2={xLeft} y2="28" stroke="rgba(10, 46, 91, 0.22)" strokeWidth="0.8" />
                      <line x1={xLeft} y1="652" x2={xLeft} y2="666" stroke="rgba(10, 46, 91, 0.22)" strokeWidth="0.8" />
                    </>
                  )}
                  <text x={xMid} y="23.5">{num}</text>
                  <text x={xMid} y="661.5">{num}</text>
                </g>
              );
            })}
          </g>

          {/* Penanda Koordinat Tepi Vertikal (A..F) */}
          <g fontFamily={monoFont} fontSize="7" fontWeight="600" fill="rgba(10, 46, 91, 0.55)" textAnchor="middle">
            {VERTICAL_BAYS.map((ltr, i) => {
              const yTop = 28 + i * 104;
              const yMid = yTop + 52;
              return (
                <g key={`row-idx-${ltr}`}>
                  {i > 0 && (
                    <>
                      <line x1="66" y1={yTop} x2="82" y2={yTop} stroke="rgba(10, 46, 91, 0.22)" strokeWidth="0.8" />
                      <line x1="718" y1={yTop} x2="734" y2={yTop} stroke="rgba(10, 46, 91, 0.22)" strokeWidth="0.8" />
                    </>
                  )}
                  <text x="74" y={yMid + 2.5}>{ltr}</text>
                  <text x="726" y={yMid + 2.5}>{ltr}</text>
                </g>
              );
            })}
          </g>

          {/* Pemisah Antar-Zona Lembar Kerja */}
          <g stroke="rgba(10, 46, 91, 0.22)" strokeWidth="0.9" strokeDasharray="8 4 2 4">
            <line x1="82" y1="206" x2="718" y2="206" />
            <line x1="82" y1="448" x2="718" y2="448" />
            <line x1="360" y1="28" x2="360" y2="206" />
            <line x1="538" y1="28" x2="538" y2="206" />
            <line x1="292" y1="448" x2="292" y2="652" />
            <line x1="500" y1="448" x2="500" y2="652" />
          </g>

          {/* ================================================================
            2. ZONA ATAS (y: 28 s/d 206) - JEMBATAN, ALINYEMEN S-C-S, SURYA
            ================================================================ */}

          {/* 2A. JEMBATAN RANGKA BAJA WARREN TRUSS & SUNGAI (x: 88..354) */}
          <g id="zone-top-bridge">
            <text x="92" y="46" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
              DTL-01 // JEMBATAN RANGKA BAJA WARREN TRUSS
            </text>

            {/* Garis Kontur Lembah Sungai */}
            <g stroke="rgba(10, 46, 91, 0.22)" strokeWidth="1" fill="none">
              <path d="M 88 128 C 118 128, 134 186, 178 190 C 218 194, 248 192, 274 188 C 308 182, 326 128, 352 128" />
              <path d="M 88 136 C 122 140, 140 194, 184 196 C 224 198, 254 196, 282 192 C 314 186, 328 138, 352 136" strokeDasharray="3 2" strokeOpacity="0.7" />
            </g>
            <path
              d="M 88 132 C 120 132, 136 186, 178 190 C 218 194, 248 192, 274 188 C 308 182, 326 132, 352 132 L 352 200 L 88 200 Z"
              fill="url(#earthHatch)"
              opacity="0.45"
            />

            {/* Elevasi Muka Air Banjir (M.A.B +0.00) & Normal (M.A.N -1.20) */}
            <line x1="120" y1="150" x2="322" y2="150" stroke="#FC8296" strokeWidth="1.2" strokeDasharray="5 3" />
            <polygon points="150,150 146,144 154,144" fill="#FC8296" />
            <text x="157" y="147.5" fontFamily={monoFont} fontSize="6.2" fontWeight="700" fill="#FC8296">
              M.A.B +0.00
            </text>

            <line x1="130" y1="168" x2="312" y2="168" stroke="rgba(10, 46, 91, 0.30)" strokeWidth="0.9" strokeDasharray="4 3" />
            <polygon points="242,168 238.5,163 245.5,163" fill="rgba(10, 46, 91, 0.35)" />
            <text x="248" y="166" fontFamily={monoFont} fontSize="6" fontWeight="600" fill="rgba(10, 46, 91, 0.58)">
              M.A.N -1.20
            </text>

            {/* Abutment & Pilar Beton Bertulang di Sungai */}
            <g stroke="rgba(10, 46, 91, 0.38)" strokeWidth="1.1" fill="url(#concreteHatch)">
              {/* Abutment Kiri & Kanan */}
              <polygon points="94,124 114,124 118,162 94,162" />
              <polygon points="330,124 350,124 350,162 326,162" />
              {/* Pilar Tengah Kiri & Kanan */}
              <rect x="172" y="130" width="12" height="58" />
              <rect x="167" y="186" width="22" height="8" />
              <rect x="260" y="130" width="12" height="58" />
              <rect x="255" y="186" width="22" height="8" />
            </g>

            {/* Geladak Jembatan & Rangka Baja Warren Truss */}
            <g stroke="rgba(10, 46, 91, 0.44)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
              {/* Geladak Jalan Pendekat */}
              <rect x="94" y="122" width="256" height="6" fill="#D3EFFA" fillOpacity="0.4" />
              {/* Top Chord Warren Truss */}
              <line x1={bridgeNodesTop[0]} y1={bridgeTopY} x2={bridgeNodesTop[5]} y2={bridgeTopY} strokeWidth="1.4" />
              {/* Batang Diagonal Segitiga Warren Truss */}
              {bridgeNodesTop.map((xTop, i) => (
                <g key={`wt-${i}`}>
                  <line x1={bridgeNodesBottom[i]} y1={bridgeDeckY} x2={xTop} y2={bridgeTopY} />
                  <line x1={xTop} y1={bridgeTopY} x2={bridgeNodesBottom[i + 1]} y2={bridgeDeckY} />
                  {/* Batang Penggantung Vertikal Halus */}
                  <line
                    x1={xTop}
                    y1={bridgeTopY}
                    x2={xTop}
                    y2={bridgeDeckY}
                    strokeOpacity="0.55"
                    strokeWidth="0.8"
                    strokeDasharray="2 2"
                  />
                  <circle cx={xTop} cy={bridgeTopY} r="1.8" fill="#D3EFFA" />
                </g>
              ))}
              {bridgeNodesBottom.map((xb, idx) => (
                <circle key={`wb-${idx}`} cx={xb} cy={bridgeDeckY} r="1.8" fill="#D3EFFA" />
              ))}
            </g>

            {/* Aksen Simpul Puncak Truss & Dimensi Bentang */}
            <circle cx={(bridgeNodesTop[2] + bridgeNodesTop[3]) / 2} cy={bridgeTopY} r="2.6" fill="#FC8296" />
            <g stroke="rgba(10, 46, 91, 0.30)" strokeWidth="0.8">
              <line x1="112" y1="60" x2="332" y2="60" />
              <line x1="112" y1="56" x2="112" y2="70" />
              <line x1="332" y1="56" x2="332" y2="70" />
            </g>
            <text x="222" y="57" fontFamily={monoFont} fontSize="6.4" fontWeight="600" fill="#0A2E5B" fillOpacity="0.65" textAnchor="middle">
              L = 36.00 m (6 x 6.00 m)
            </text>
          </g>

              {/* 2B. ALINYEMEN HORIZONTAL JALAN RAYA S-C-S (x: 360..538) */}
        <g id="zone-top-alignment">
              <text x="366" y="46" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                ALINYEMEN S-C-S
              </text>

              {/* Garis Tangen Konstruksi Menuju PI */}
              <g stroke="rgba(10, 46, 91, 0.25)" strokeWidth="0.9" strokeDasharray="4 3">
                <line x1="372" y1="184" x2="449" y2="64" />
                <line x1="449" y1="64" x2="526" y2="184" />
              </g>

              {/* Lebar Badan Jalan S-C-S (Tepi Kiri & Kanan) */}
              <g stroke="rgba(10, 46, 91, 0.36)" strokeWidth="1.2" fill="none">
                <path d="M 368 180 L 392 142 Q 449 74, 506 142 L 530 180" />
                <path d="M 384 188 L 404 156 Q 449 98, 494 156 L 514 188" />
              </g>

              {/* Garis As Jalan (Centerline Crimson Pink) */}
              <path
                d="M 376 184 L 398 149 Q 449 86, 500 149 L 522 184"
                stroke="#FC8296"
                strokeWidth="1.3"
                strokeDasharray="6 3 1.5 3"
                fill="none"
              />

              {/* Pusat Lingkaran & Vektor Jari-Jari R=45.0m */}
              <line x1="449" y1="176" x2="449" y2="118" stroke="#FC8296" strokeWidth="1.1" />
              <polygon points="449,116 446.5,122 451.5,122" fill="#FC8296" />
              <line x1="449" y1="176" x2="404" y2="140" stroke="rgba(10, 46, 91, 0.24)" strokeWidth="0.8" strokeDasharray="3 2" />
              <line x1="449" y1="176" x2="494" y2="140" stroke="rgba(10, 46, 91, 0.24)" strokeWidth="0.8" strokeDasharray="3 2" />

              {/* Panah Vektor Arah Lalulintas */}
              <g stroke="rgba(10, 46, 91, 0.45)" strokeWidth="1.1">
                <line x1="382" y1="166" x2="390" y2="154" />
                <polyline points="385,155 390,154 390,159" />
                <line x1="506" y1="154" x2="514" y2="166" />
                <polyline points="509,164 514,166 515,161" />
              </g>

              {/* Titik Koordinat PI, TS, SC, CS, ST */}
              <circle cx="449" cy="64" r="3" stroke="#FC8296" strokeWidth="1.2" fill="#FFFFFF" />
              <circle cx="449" cy="64" r="1.2" fill="#FC8296" />
              <circle cx="398" cy="149" r="2" fill="#0A2E5B" fillOpacity="0.55" />
              <circle cx="418" cy="126" r="2" fill="#0A2E5B" fillOpacity="0.55" />
              <circle cx="480" cy="126" r="2" fill="#0A2E5B" fillOpacity="0.55" />
              <circle cx="500" cy="149" r="2" fill="#0A2E5B" fillOpacity="0.55" />
              <circle cx="449" cy="176" r="2" stroke="#0A2E5B" strokeOpacity="0.45" fill="#D3EFFA" />

              <g fontFamily={monoFont} fontSize="6" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                <text x="455" y="64">PI</text>
                <text x="382" y="146">TS</text>
                <text x="405" y="121">SC</text>
                <text x="484" y="121">CS</text>
                <text x="506" y="146">ST</text>
                <text x="453" y="150" fill="#FC8296">R=45.0m</text>
                <text x="449" y="192" textAnchor="middle">Δ = 58°14&apos;</text>
              </g>
            </g>

            {/* 2C. BUSUR LINTASAN MATAHARI (SUN-PATH PROTRACTOR -7.8° LS) (x: 538..718) */}
            <g id="zone-top-sunpath">
              <text x="546" y="46" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                BUSUR SURYA -7.8° LS
              </text>

              {/* Lingkaran Busur Altitude Protractor */}
              <g stroke="rgba(10, 46, 91, 0.24)" strokeWidth="0.9" fill="none">
                <circle cx="628" cy="126" r="56" />
                <circle cx="628" cy="126" r="38" strokeDasharray="3 3" />
                <circle cx="628" cy="126" r="20" strokeOpacity="0.6" />
                {/* Sumbu E-W & N-S */}
                <line x1="564" y1="126" x2="692" y2="126" />
                <line x1="628" y1="62" x2="628" y2="190" />
                {/* Diagonal 45 deg Protractor Ticks */}
                <line x1="588" y1="86" x2="668" y2="166" strokeOpacity="0.35" strokeDasharray="2 3" />
                <line x1="668" y1="86" x2="588" y2="166" strokeOpacity="0.35" strokeDasharray="2 3" />
              </g>

              {/* Busur Lintas Matahari & Sudut Bayangan Crimson Pink */}
              <path d="M 576 112 Q 628 74, 680 112" stroke="#FC8296" strokeWidth="1.4" fill="none" />
              <line x1="658" y1="96" x2="604" y2="150" stroke="#FC8296" strokeWidth="1.1" strokeDasharray="4 2.5" />
              <line x1="628" y1="126" x2="665" y2="100" stroke="#FC8296" strokeWidth="1" />
              <circle cx="590" cy="100" r="2.2" fill="#FC8296" />
              <circle cx="628" cy="93" r="2.8" fill="#FC8296" />
              <circle cx="662" cy="99" r="2.2" fill="#FC8296" />
              {/* Tapak Massa Mini di Pusat */}
              <rect x="622" y="121" width="12" height="10" stroke="rgba(10, 46, 91, 0.45)" strokeWidth="1" fill="#D3EFFA" />

              <g fontFamily={monoFont} fontSize="5.8" fontWeight="600" fill="rgba(10, 46, 91, 0.65)">
                <text x="628" y="59" textAnchor="middle">U / 0°</text>
                <text x="694" y="128">T</text>
                <text x="556" y="128">B</text>
                <text x="628" y="198" textAnchor="middle">S / BAYANGAN 64°</text>
                <text x="646" y="88" fill="#FC8296">12:00</text>
              </g>
            </g>

            {/* ================================================================
            3. ZONA TENGAH (y: 208 s/d 446) - POTONGAN & TAMPAK ARSITEKTUR
            ================================================================ */}
            <g id="zone-mid-architecture">
              <text x="90" y="220" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                POTONGAN A-A &amp; TAMPAK DEPAN KOMPOSIT // JOGLO - STRUKTUR BERTINGKAT
              </text>

              {/* 3A. Deretan Sumbu As Kolom Vertikal (A..H) + Dimensi Jarak */}
              {COLUMN_AXES.map((col, idx) => {
                const nextCol = COLUMN_AXES[idx + 1];
                return (
                  <g key={`axis-${col.id}`}>
                    {/* Garis Sumbu As Kolom Putus-Putus Titik */}
                    <line
                      x1={col.x}
                      y1="238"
                      x2={col.x}
                      y2="438"
                      stroke="rgba(10, 46, 91, 0.24)"
                      strokeWidth="0.9"
                      strokeDasharray="10 3 2 3"
                    />
                    {/* Balon Kode Kolom di Puncak */}
                    <circle cx={col.x} cy="230" r="7.5" stroke="rgba(10, 46, 91, 0.40)" strokeWidth="1" fill="#FFFFFF" fillOpacity="0.65" />
                    <text x={col.x} y="232.5" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" textAnchor="middle">
                      {col.id}
                    </text>

                    {/* Garis Ukur Jarak Kolom */}
                    {nextCol && col.spanLabel && (
                      <g>
                        <line x1={col.x} y1="246" x2={nextCol.x} y2="246" stroke="rgba(10, 46, 91, 0.30)" strokeWidth="0.8" />
                        <line x1={col.x - 2.5} y1="248.5" x2={col.x + 2.5} y2="243.5" stroke="rgba(10, 46, 91, 0.45)" strokeWidth="1" />
                        <line x1={nextCol.x - 2.5} y1="248.5" x2={nextCol.x + 2.5} y2="243.5" stroke="rgba(10, 46, 91, 0.45)" strokeWidth="1" />
                        <text
                          x={(col.x + nextCol.x) / 2}
                          y="243.5"
                          fontFamily={monoFont}
                          fontSize="6"
                          fontWeight="600"
                          fill="#0A2E5B"
                          fillOpacity="0.65"
                          textAnchor="middle"
                        >
                          {col.spanLabel}
                        </text>
                      </g>
                    )}
                  </g>
                );
              })}

              {/* Garis Datum Tanah ±0.00 Membentang Penuh */}
              <line x1="88" y1="416" x2="712" y2="416" stroke="rgba(10, 46, 91, 0.46)" strokeWidth="1.4" />
              <rect x="96" y="416" width="540" height="8" fill="url(#earthHatch)" opacity="0.45" />

              {/* 3B. SAYAP KIRI (A..D / x: 102..318): POTONGAN PAVILIUN TROPIS JOGLO & SOKO GURU */}
              <g stroke="rgba(10, 46, 91, 0.38)" strokeWidth="1.2" strokeLinecap="round" strokeLinejoin="round">
                {/* Batur / Plinth Dasar Joglo */}
                <rect x="108" y="408" width="210" height="8" fill="#D3EFFA" fillOpacity="0.35" />

                {/* 4 Tiang Soko Guru Kayu & Kolom Veranda */}
                <rect x="115" y="330" width="6" height="78" fill="#D3EFFA" />
                <rect x="155" y="330" width="6" height="78" fill="#D3EFFA" />
                <rect x="208" y="302" width="7" height="106" fill="url(#concreteHatch)" />
                <rect x="261" y="302" width="7" height="106" fill="url(#concreteHatch)" />
                {/* Balok Tumpangsari Stepped Core Joglo */}
                <rect x="202" y="302" width="72" height="5" fill="#D3EFFA" />
                <rect x="208" y="296" width="60" height="6" fill="#D3EFFA" />
                <rect x="215" y="290" width="46" height="6" fill="#D3EFFA" />

                {/* Kisi Kayu Terbuka Pavilion Joglo */}
                {[170, 178, 186, 194, 282, 290, 298, 306].map((lx) => (
                  <line key={`jg-louv-${lx}`} x1={lx} y1="336" x2={lx} y2="408" strokeWidth="0.7" strokeOpacity="0.55" />
                ))}

                {/* Atap Bawah Kemiringan 32° & Kuda-Kuda Atas Tajug 48° */}
                <polyline points="100,334 196,304 280,304 318,322" fill="none" />
                <line x1="100" y1="338" x2="196" y2="308" strokeWidth="0.9" />
                {/* Kuda-kuda atas 48° */}
                <polygon points="196,304 238,258 280,304" fill="none" strokeWidth="1.25" />
                {/* Usuk / Rangka Diagonal Kuda-Kuda Kayu */}
                <line x1="238" y1="258" x2="238" y2="304" />
                <line x1="217" y1="281" x2="238" y2="304" strokeWidth="0.9" />
                <line x1="259" y1="281" x2="238" y2="304" strokeWidth="0.9" />
                <line x1="217" y1="281" x2="259" y2="281" strokeWidth="0.9" />
                {/* Penutup Puncak Mahkota (Wuwungan) */}
                <line x1="230" y1="256" x2="246" y2="256" strokeWidth="1.5" />
              </g>

              {/* Indikator Sudut Kemiringan Atap 32° & 48° */}
              <g fontFamily={monoFont} fontSize="6.2" fontWeight="700">
                <path d="M 122 334 A 18 18 0 0 0 119 327" stroke="#FC8296" strokeWidth="1.1" fill="none" />
                <line x1="100" y1="334" x2="132" y2="334" stroke="#FC8296" strokeWidth="0.8" strokeDasharray="2 2" />
                <text x="125" y="325" fill="#FC8296">32°</text>

                <path d="M 214 304 A 16 16 0 0 0 209 292" stroke="#FC8296" strokeWidth="1.1" fill="none" />
                <text x="176" y="290" fill="#FC8296">48°</text>
              </g>

              {/* 3C. SAYAP TENGAH-KANAN (D..H / x: 318..618): GEDUNG BERTINGKAT MODERN + RANGKA ATAP + TANGGA */}
              <g stroke="rgba(10, 46, 91, 0.36)" strokeWidth="1.1">
                {/* Pondasi Tie Strip di Bawah Kolom D..H */}
                {[118, 158, 238, 318, 378, 458, 538, 618].map((cx) => (
                  <g key={`ft-${cx}`}>
                    <rect x={cx - 4} y="416" width="8" height="12" fill="url(#concreteHatch)" />
                    <rect x={cx - 10} y="428" width="20" height="5" fill="url(#concreteHatch)" />
                  </g>
                ))}

                {/* Kolom Struktur Utama D, E, F, G, H */}
                {[318, 378, 458, 538, 618].map((cx) => (
                  <rect key={`col-bldg-${cx}`} x={cx - 3.5} y="296" width="7" height="120" fill="#D3EFFA" />
                ))}

                {/* Pelat Lantai Beton Bertulang 3 Lantai (+3.60, +7.20, +10.80) */}
                {[296, 336, 376].map((fy) => (
                  <g key={`slab-${fy}`}>
                    <rect x="312" y={fy} width="320" height="5" fill="url(#concreteHatch)" />
                    {/* Teras / Balkon Kantilever Kanan */}
                    <line x1="618" y1={fy + 5} x2="632" y2={fy + 5} />
                  </g>
                ))}

                {/* Kuda-Kuda Rangka Atap Baja Modern (D..H: 318..618) */}
                <polyline points="308,296 468,262 628,296" fill="none" strokeWidth="1.3" />
                <line x1="308" y1="296" x2="628" y2="296" strokeWidth="1.2" />
                {trussBotNodes.map((nx, i) => {
                  const distFromCenter = Math.abs(nx - 468);
                  const topY = trussPeakY + (distFromCenter / 160) * (trussEaveY - trussPeakY);
                  const nextNx = trussBotNodes[i + 1];
                  const nextDist = nextNx !== undefined ? Math.abs(nextNx - 468) : 0;
                  const nextTopY = trussPeakY + (nextDist / 160) * (trussEaveY - trussPeakY);
                  return (
                    <g key={`tr-${nx}`}>
                      <line x1={nx} y1={trussEaveY} x2={nx} y2={topY} strokeWidth="0.9" />
                      {nextNx !== undefined && (
                        <line
                          x1={nx < 468 ? nx : nextNx}
                          y1={trussEaveY}
                          x2={nx < 468 ? nextNx : nx}
                          y2={nx < 468 ? nextTopY : topY}
                          strokeWidth="0.9"
                        />
                      )}
                    </g>
                  );
                })}

                {/* Kisi-Kisi Fasad Sekunder (Brise-Soleil) di Bay D..E & Kanan */}
                {leftLouvers.map((fx) => (
                  <g key={`fl-l-${fx}`}>
                    <line x1={fx} y1="302" x2={fx} y2="335" strokeWidth="0.8" strokeOpacity="0.65" />
                    <line x1={fx} y1="342" x2={fx} y2="375" strokeWidth="0.8" strokeOpacity="0.65" />
                  </g>
                ))}
                {rightLouversUpper.map((fx) => (
                  <line key={`fl-ru-${fx}`} x1={fx} y1="302" x2={fx} y2="335" strokeWidth="0.8" strokeOpacity="0.65" />
                ))}
                {rightLouversLower.map((fx) => (
                  <line key={`fl-rl-${fx}`} x1={fx} y1="342" x2={fx} y2="375" strokeWidth="0.8" strokeOpacity="0.65" />
                ))}

                {/* Jendela Kaca Fasad Berbingkai di Lantai Dasar & Menengah */}
                <rect x="330" y="384" width="38" height="32" fill="#D3EFFA" fillOpacity="0.35" />
                <rect x="472" y="305" width="54" height="31" fill="#D3EFFA" fillOpacity="0.35" />
                <line x1="499" y1="305" x2="499" y2="336" strokeWidth="0.8" />
                <rect x="550" y="345" width="56" height="31" fill="#D3EFFA" fillOpacity="0.35" />
                <rect x="472" y="384" width="134" height="32" fill="#D3EFFA" fillOpacity="0.35" />
                <line x1="518" y1="384" x2="518" y2="416" strokeWidth="0.8" />
                <line x1="564" y1="384" x2="564" y2="416" strokeWidth="0.8" />

                {/* Potongan Tangga Antar-Lantai di Bay E..F (x: 382..454) */}
                <g stroke="rgba(10, 46, 91, 0.44)" strokeWidth="1" fill="none">
                  {/* Lantai 1 -> Lantai 2 (382..452) */}
                  <path d={buildStairFlightPath(384, 416, 422, 396, 6)} />
                  <line x1="422" y1="396" x2="452" y2="396" strokeWidth="1.2" />
                  <path d={buildStairFlightPath(452, 396, 412, 381, 6)} />
                  {/* Lantai 2 -> Lantai 3 */}
                  <path d={buildStairFlightPath(384, 376, 422, 356, 6)} />
                  <line x1="422" y1="356" x2="452" y2="356" strokeWidth="1.2" />
                  <path d={buildStairFlightPath(452, 356, 412, 341, 6)} />
                  {/* Lantai 3 -> Atap */}
                  <path d={buildStairFlightPath(384, 336, 422, 316, 6)} />
                  <line x1="422" y1="316" x2="452" y2="316" strokeWidth="1.2" />
                  <path d={buildStairFlightPath(452, 316, 412, 301, 6)} />
                  {/* Garis Railling Tangga */}
                  <line x1="384" y1="409" x2="422" y2="389" strokeOpacity="0.45" strokeWidth="0.7" />
                  <line x1="384" y1="369" x2="422" y2="349" strokeOpacity="0.45" strokeWidth="0.7" />
                </g>
              </g>

              {/* Garis Sumbu Potongan SECTION A-A Crimson Pink */}
              <g>
                <line x1="418" y1="252" x2="418" y2="438" stroke="#FC8296" strokeWidth="1.1" strokeDasharray="6 3 2 3" />
                <circle cx="418" cy="252" r="2.2" fill="#FC8296" />
              </g>

              {/* 3D. Balon Penanda Elevasi Lantai (EL. ±0.00 s/d +10.80) + Aksen Panah Crimson Pink */}
              <g>
                {FLOOR_ELEVATIONS.map((el) => (
                  <g key={`el-${el.label}`}>
                    <line
                      x1="628"
                      y1={el.y}
                      x2="708"
                      y2={el.y}
                      stroke="rgba(10, 46, 91, 0.25)"
                      strokeWidth="0.8"
                      strokeDasharray="3 2"
                    />
                    {/* Simbol Panah Segitiga Level Crimson Pink */}
                    <polygon
                      points={`650,${el.y} 645,${el.y - 6} 655,${el.y - 6}`}
                      fill="#FC8296"
                      stroke="#FC8296"
                      strokeWidth="0.6"
                    />
                    <line x1="644" y1={el.y - 6} x2="706" y2={el.y - 6} stroke="#FC8296" strokeWidth="0.9" />
                    <text
                      x="658"
                      y={el.y - 9}
                      fontFamily={monoFont}
                      fontSize="6.6"
                      fontWeight="700"
                      fill="#0A2E5B"
                    >
                      {el.label}
                    </text>
                  </g>
                ))}
              </g>
            </g>

            {/* ================================================================
            4. ZONA BAWAH (y: 450 s/d 650) - PONDASI, JALAN, & MASTERPLAN
            ================================================================ */}

            {/* 4A. KIRI BAWAH (x: 88..288): DETAIL PONDASI TELAPAK BETON BERTULANG */}
            <g id="zone-bot-foundation">
              <text x="92" y="464" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                DTL-02 // PONDASI TELAPAK (-1.80 m)
              </text>

              {/* Arsiran Tanah Galian di Kiri & Kanan Pondasi */}
              <rect x="94" y="490" width="38" height="128" fill="url(#earthHatch)" opacity="0.65" />
              <rect x="224" y="490" width="24" height="128" fill="url(#earthHatch)" opacity="0.65" />
              <line x1="92" y1="490" x2="256" y2="490" stroke="rgba(10, 46, 91, 0.40)" strokeWidth="1.2" />

              {/* Kolom Pedestal, Sloof, Telapak Beton Bertulang, & Lantai Kerja */}
              <g stroke="rgba(10, 46, 91, 0.44)" strokeWidth="1.15" fill="url(#concreteHatch)">
                {/* Balok Sloof */}
                <rect x="122" y="494" width="112" height="18" />
                {/* Kolom Struktur & Pedestal */}
                <rect x="169" y="472" width="18" height="114" />
                {/* Footplate / Pile Cap Berundak */}
                <polygon points="169,572 187,572 222,588 222,608 134,608 134,588" />
                {/* Lantai Kerja (Lean Concrete) & Pasir Urug */}
                <rect x="128" y="608" width="100" height="6" fill="#D3EFFA" />
                <rect x="128" y="614" width="100" height="7" fill="url(#pavementGranularHatch)" />
                {/* Tiang Pancang Mini / Bored Pile */}
                <rect x="148" y="614" width="10" height="24" />
                <rect x="198" y="614" width="10" height="24" />
              </g>

              {/* Tulangan Baja & Sengkang Beraksen Crimson Pink (#FC8296) */}
              <g stroke="#FC8296" strokeWidth="1.2" fill="none" strokeLinecap="round">
                {/* Tulangan Utama Kolom */}
                <line x1="173" y1="474" x2="173" y2="600" />
                <line x1="183" y1="474" x2="183" y2="600" />
                {/* Tulangan Bawah Telapak + Kait Pengangkuran */}
                <polyline points="139,590 139,602 217,602 217,590" />
                {/* Tulangan Sloof */}
                <line x1="125" y1="498" x2="231" y2="498" strokeWidth="0.9" />
                <line x1="125" y1="508" x2="231" y2="508" strokeWidth="0.9" />
              </g>
              {/* Sengkang Horizontal Kolom & Sloof */}
              <g stroke="rgba(10, 46, 91, 0.42)" strokeWidth="0.8">
                {[482, 492, 522, 534, 546, 558, 570].map((sy) => (
                  <line key={`sk-${sy}`} x1="172" y1={sy} x2="184" y2={sy} />
                ))}
              </g>

              {/* Dimensi Kedalaman (-1.80 m) & Label Komponen */}
              <g stroke="rgba(10, 46, 91, 0.34)" strokeWidth="0.8">
                <line x1="258" y1="490" x2="258" y2="608" />
                <line x1="252" y1="490" x2="263" y2="490" />
                <line x1="252" y1="608" x2="263" y2="608" />
              </g>
              <g fontFamily={monoFont} fontSize="6" fontWeight="600" fill="#0A2E5B" fillOpacity="0.72">
                <text x="261" y="487">±0.00</text>
                <text x="261" y="553" fill="#FC8296" fontWeight="700">-1.80m</text>
                <text x="102" y="484">SLOOF</text>
                <text x="94" y="636">LANTAI KERJA</text>
                <text x="218" y="636">TULANGAN Ø12</text>
              </g>
            </g>

            {/* 4B. TENGAH BAWAH (x: 296..496): POTONGAN MELINTANG JALAN & DRAINASE U-DITCH */}
            <g id="zone-bot-road">
              <text x="300" y="464" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                DTL-03 // PERKERASAN JALAN &amp; U-DITCH
              </text>

              {/* Garis Sumbu As Jalan 2% Crown */}
              <line x1="396" y1="488" x2="396" y2="578" stroke="#FC8296" strokeWidth="1" strokeDasharray="5 2.5 1.5 2.5" />
              {/* Kemiringan Melintang 2% Arrow */}
              <line x1="354" y1="504" x2="386" y2="500" stroke="#FC8296" strokeWidth="0.9" />
              <polyline points="359,501 354,504 360,506" stroke="#FC8296" strokeWidth="0.9" fill="none" />
              <text x="370" y="497" fontFamily={monoFont} fontSize="6" fontWeight="700" fill="#FC8296" textAnchor="middle">
                SLOPE 2%
              </text>

              {/* Subgrade Earth Bedding */}
              <rect x="302" y="546" width="188" height="24" fill="url(#earthHatch)" opacity="0.55" />

              {/* Lapisan Struktur Perkerasan Jalan (AC-WC, AC-BC, LPA, LPB) */}
              <g stroke="rgba(10, 46, 91, 0.40)" strokeWidth="1">
                {/* AC-WC (Surface) */}
                <polygon points="334,518 396,514 458,518 458,522 396,518 334,522" fill="#0A2E5B" fillOpacity="0.14" />
                {/* AC-BC (Binder) */}
                <polygon points="334,522 396,518 458,522 458,528 396,524 334,528" fill="#D3EFFA" fillOpacity="0.45" />
                {/* LPA (Lapis Pondasi Atas) */}
                <polygon points="334,528 396,524 458,528 458,537 396,533 334,537" fill="url(#pavementGranularHatch)" />
                {/* LPB (Lapis Pondasi Bawah) */}
                <polygon points="334,537 396,533 458,537 458,548 396,544 334,548" fill="url(#concreteHatch)" />

                {/* Kanstin Trotoar Kiri & Kanan */}
                <rect x="328" y="510" width="6" height="18" fill="#FFFFFF" fillOpacity="0.65" />
                <rect x="458" y="510" width="6" height="18" fill="#FFFFFF" fillOpacity="0.65" />
                {/* Permukaan Trotoar */}
                <rect x="315" y="512" width="13" height="6" fill="url(#concreteHatch)" />
                <rect x="464" y="512" width="13" height="6" fill="url(#concreteHatch)" />

                {/* Gorong-Gorong Saluran U-Ditch Beton Kiri & Kanan */}
                <polyline points="302,512 302,542 315,542 315,512" fill="none" strokeWidth="1.25" />
                <polyline points="305,512 305,538 312,538 312,512" fill="none" strokeWidth="0.9" />
                <polyline points="477,512 477,542 490,542 490,512" fill="none" strokeWidth="1.25" />
                <polyline points="480,512 480,538 487,538 487,512" fill="none" strokeWidth="0.9" />
              </g>

              {/* Muka Air Saluran U-Ditch (Crimson Pink Accent) */}
              <line x1="305.5" y1="531" x2="311.5" y2="531" stroke="#FC8296" strokeWidth="1.2" />
              <line x1="480.5" y1="531" x2="486.5" y2="531" stroke="#FC8296" strokeWidth="1.2" />

              {/* Garis Dimensi Lebar Jalan & Callout Lapisan */}
              <g stroke="rgba(10, 46, 91, 0.30)" strokeWidth="0.8">
                <line x1="334" y1="564" x2="458" y2="564" />
                <line x1="334" y1="556" x2="334" y2="568" />
                <line x1="458" y1="556" x2="458" y2="568" />
                {/* Garis Tunjuk Callout */}
                <polyline points="366,520 356,586 304,586" fill="none" />
                <polyline points="376,532 368,602 304,602" fill="none" />
                <polyline points="424,540 434,586 488,586" fill="none" />
                <polyline points="483,542 478,602 488,602" fill="none" />
              </g>
              <g fontFamily={monoFont} fontSize="5.9" fontWeight="600" fill="#0A2E5B" fillOpacity="0.72">
                <text x="396" y="573" textAnchor="middle">LEBAR PERKERASAN 7.00 m</text>
                <text x="304" y="583.5">AC-WC / AC-BC (10 cm)</text>
                <text x="304" y="599.5">LPA / LPB AGREGAT</text>
                <text x="488" y="583.5" textAnchor="end">KANSTIN TROTOAR</text>
                <text x="488" y="599.5" textAnchor="end">SALURAN U-DITCH</text>
                <text x="396" y="632" textAnchor="middle" fillOpacity="0.58">
                  CBR SUBGRADE &gt;= 6.0% // COMPACTED
                </text>
              </g>
            </g>

            {/* 4C. KANAN BAWAH (x: 504..714): DENAH BLOK MASTERPLAN, KOMPAS & KOP GAMBAR */}
            <g id="zone-bot-masterplan">
              <text x="508" y="464" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" fillOpacity="0.68">
                DENAH BLOK KOTA &amp; KOP GAMBAR
              </text>

              {/* Denah Tata Ruang Blok Perkotaan & Bundaran Jalan */}
              <g stroke="rgba(10, 46, 91, 0.34)" strokeWidth="1" fill="none">
                {/* Sumbu Jalan Arteri Horizontal & Vertikal ke Bundaran */}
                <line x1="508" y1="510" x2="554" y2="510" />
                <line x1="508" y1="528" x2="554" y2="528" />
                <line x1="598" y1="510" x2="660" y2="510" />
                <line x1="598" y1="528" x2="660" y2="528" />
                <line x1="567" y1="472" x2="567" y2="497" />
                <line x1="585" y1="472" x2="585" y2="497" />
                <line x1="567" y1="541" x2="567" y2="568" />
                <line x1="585" y1="541" x2="585" y2="568" />

                {/* Bundaran Pusat & Pulau Tengah Crimson Pink */}
                <circle cx="576" cy="519" r="22" />
                <circle cx="576" cy="519" r="10" stroke="#FC8296" strokeWidth="1.2" fill="#D3EFFA" fillOpacity="0.4" />
                <circle cx="576" cy="519" r="2.2" fill="#FC8296" stroke="none" />

                {/* Tapak Blok Bangunan & Garis Sempadan Bangunan (GSB) */}
                <rect x="514" y="476" width="40" height="26" fill="url(#concreteHatch)" />
                <rect x="514" y="536" width="40" height="28" fill="url(#concreteHatch)" />
                <rect x="602" y="476" width="44" height="26" fill="url(#concreteHatch)" />
                <rect x="602" y="536" width="52" height="28" fill="url(#concreteHatch)" />
                <rect x="518" y="480" width="32" height="18" strokeDasharray="2 2" strokeOpacity="0.6" />
              </g>

              {/* Kompas Utara Arsitektur */}
              <g transform="translate(686, 496)">
                <circle cx="0" cy="0" r="14" stroke="rgba(10, 46, 91, 0.30)" strokeWidth="0.9" fill="#FFFFFF" fillOpacity="0.5" />
                <line x1="-10" y1="0" x2="10" y2="0" stroke="rgba(10, 46, 91, 0.25)" strokeWidth="0.8" />
                <line x1="0" y1="-10" x2="0" y2="10" stroke="rgba(10, 46, 91, 0.25)" strokeWidth="0.8" />
                <polygon points="0,-13 -3.5,2 0,-1 3.5,2" fill="#FC8296" />
                <text x="0" y="-17" fontFamily={monoFont} fontSize="7" fontWeight="700" fill="#0A2E5B" textAnchor="middle">
                  U
                </text>
              </g>

              {/* Tabel Kop Gambar Teknis (Architectural Title Block) */}
              <g stroke="rgba(10, 46, 91, 0.38)" strokeWidth="1" fill="none">
                <rect x="506" y="580" width="206" height="66" fill="#FFFFFF" fillOpacity="0.48" />
                <line x1="506" y1="600" x2="712" y2="600" />
                <line x1="506" y1="622" x2="712" y2="622" />
                <line x1="636" y1="600" x2="636" y2="646" />
              </g>
              <circle cx="515" cy="590" r="2.6" fill="#FC8296" />
              <g fontFamily={sansFont} fill="#0A2E5B">
                <text x="522" y="592.5" fontSize="7.2" fontWeight="800" letterSpacing="0.03em">
                  PROYEK ARSCITY URBAN &amp; CIVIL ENGINE
                </text>
              </g>
              <g fontFamily={monoFont} fontSize="6.1" fontWeight="600" fill="#0A2E5B" fillOpacity="0.78">
                <text x="512" y="613.5">GRID YOGYAKARTA (-7.8° LS)</text>
                <text x="642" y="613.5">LBR: A-01/S-04</text>
                <text x="512" y="636.5">SKALA 1:100 / 1:500</text>
                <text x="642" y="636.5">UNIT: MM / M</text>
              </g>
            </g>
          </svg>
        </div>
        );
};

        export default ArchitecturalVectorDiorama;
