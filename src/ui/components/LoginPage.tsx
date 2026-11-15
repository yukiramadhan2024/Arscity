import React, { useState, useEffect, useRef } from 'react';
import {
  RotateCcw,
  FolderOpen,
  Upload,
  Volume2,
  VolumeX,
  ArrowRight,
  Compass,
  Building2,
  Route,
  Clock,
} from 'lucide-react';
import { useUIStore } from '../state/useUIStore';
import { ArscityLogo } from './ArscityLogo';
import { ArchitecturalVectorDiorama } from './ArchitecturalVectorDiorama';
import { IndexedDBStorage, SavedMapMeta } from '../../io/IndexedDBStorage';
import { GeoJSONImporter } from '../../io/GeoJSONImporter';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { showSnackbar } from '../state/useSnackbarStore';
import { CitySaveData } from '../../io/CitySerializer';
import { createMalioboroMapData } from '../../world/MalioboroPreset';

export interface LoginPageProps {
  onSuccess?: () => void;
}

export const ArchitecturalCityBackground: React.FC<React.HTMLAttributes<HTMLDivElement>> = (props) => (
  <div {...props} style={{ pointerEvents: 'none', ...(props.style || {}) }} />
);

interface CityLaunchSummary {
  id: string | null;
  name: string;
  buildingCount: number;
  roadLengthKm: number;
  timeOfDay: number;
  isFallbackPreset: boolean;
}

function formatWibClock(hourFloat: number): string {
  const normalized = ((hourFloat % 24) + 24) % 24;
  const hh = Math.floor(normalized);
  const mm = Math.round((normalized - hh) * 60) % 60;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')} WIB`;
}

function computeRoadLengthKmFromSave(data: CitySaveData): number {
  const edges = data?.roads?.edges || [];
  let totalMeters = 0;
  for (const edge of edges) {
    if (typeof edge.length === 'number' && Number.isFinite(edge.length)) {
      totalMeters += edge.length;
    } else if (Array.isArray(edge.controlPoints) && edge.controlPoints.length >= 2) {
      const p0 = edge.controlPoints[0];
      const pN = edge.controlPoints[edge.controlPoints.length - 1];
      totalMeters += Math.hypot((pN[0] || 0) - (p0[0] || 0), (pN[2] || 0) - (p0[2] || 0));
    }
  }
  return totalMeters / 1000;
}

const OUTER_GEODETIC_MARKS: Array<{ x: number; y: number; code: string }> = [
  { x: 64, y: 74, code: 'BM-01' },
  { x: 430, y: 60, code: 'BM-02' },
  { x: 745, y: 58, code: 'BM-03' },
  { x: 1015, y: 62, code: 'BM-04' },
  { x: 1368, y: 94, code: 'BM-05' },
  { x: 58, y: 450, code: 'GCP-01' },
  { x: 1384, y: 450, code: 'GCP-02' },
  { x: 70, y: 832, code: 'BM-06' },
  { x: 495, y: 846, code: 'BM-07' },
  { x: 935, y: 846, code: 'BM-08' },
  { x: 1366, y: 824, code: 'BM-09' },
];

const PARCEL_CLUSTERS: Array<{ x: number; y: number; rot: number; cols: number; rows: number }> = [
  { x: 120, y: 12, rot: -14, cols: 5, rows: 2 },
  { x: 520, y: 16, rot: 8, cols: 6, rows: 2 },
  { x: 960, y: 18, rot: -11, cols: 5, rows: 2 },
  { x: 36, y: 585, rot: 17, cols: 3, rows: 4 },
  { x: 340, y: 765, rot: -9, cols: 6, rows: 2 },
  { x: 760, y: 762, rot: 12, cols: 5, rows: 2 },
  { x: 1185, y: 715, rot: -16, cols: 4, rows: 3 },
  { x: 1265, y: 270, rot: 19, cols: 3, rows: 4 },
];

const CROSSWALK_OFFSETS = [-12, -6, 0, 6, 12];

/**
 * LoginPage - Halaman Masuk Utama Arscity
 *
 * Desain arsitektural 2 kolom yang presisi, mewah, dan bertema pastel:
 * - Menggunakan palet pastel wajib: Seal Blue (#DBF2FC/#D3EFFA), Navy Blue (#072D59/#0A2E5B), Crimson Pink (#FD6E8E/#FC8296)
 * - Latar belakang penuh layar (100vw x 100vh) berupa peta CAD masterplan, kontur bukit, kavling miring, dan jaringan jalan
 * - Kolom kanan terisi penuh oleh lembar gambar kerja arsitektur dan teknik sipil monoline 100% SVG
 */
export const LoginPage: React.FC<LoginPageProps> = ({ onSuccess }) => {
  const {
    loginAsGuest,
    openMapHub,
    loadMap,
    engine,
    openNewMapCustomizer,
    setShowCustomBuildingStudio,
  } = useUIStore();

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [savedMaps, setSavedMaps] = useState<SavedMapMeta[]>([]);
  const [latestSummary, setLatestSummary] = useState<CityLaunchSummary>(() => {
    const preset = createMalioboroMapData();
    return {
      id: null,
      name: preset.cityTitle || 'Koridor Malioboro Yogyakarta',
      buildingCount: (preset.buildings?.length || 0) + (preset.customBuildings?.length || 0),
      roadLengthKm: computeRoadLengthKmFromSave(preset),
      timeOfDay: preset.environment?.timeOfDay ?? 16.25,
      isFallbackPreset: true,
    };
  });
  const [isAudioMuted, setIsAudioMuted] = useState<boolean>(true);
  const [isImporting, setIsImporting] = useState<boolean>(false);

  useEffect(() => {
    let isMounted = true;
    IndexedDBStorage.listSavedMaps()
      .then(async (list) => {
        if (!isMounted || !list || list.length === 0) return;
        setSavedMaps(list);
        const latestMeta = list[0];
        const saveData = await IndexedDBStorage.loadMapById(latestMeta.id);
        if (!isMounted) return;
        if (saveData) {
          setLatestSummary({
            id: latestMeta.id,
            name: saveData.cityTitle || latestMeta.name,
            buildingCount:
              (saveData.buildings?.length || 0) + (saveData.customBuildings?.length || 0),
            roadLengthKm: computeRoadLengthKmFromSave(saveData),
            timeOfDay: saveData.environment?.timeOfDay ?? 16.25,
            isFallbackPreset: false,
          });
        } else {
          setLatestSummary({
            id: latestMeta.id,
            name: latestMeta.name,
            buildingCount: latestMeta.buildingCount || 0,
            roadLengthKm: (latestMeta.roadCount || 0) * 0.06,
            timeOfDay: 16.25,
            isFallbackPreset: false,
          });
        }
      })
      .catch(() => { });
    return () => {
      isMounted = false;
    };
  }, []);

  const handleStartPlay = () => {
    proceduralAudio.playTaptic('medium');
    loginAsGuest();
    useUIStore.setState({ isMapHubOpen: false });
    openNewMapCustomizer();
    if (onSuccess) onSuccess();
  };

  const handleContinueLast = async () => {
    proceduralAudio.playTaptic('medium');
    loginAsGuest();
    if (latestSummary.id && savedMaps.length > 0) {
      await loadMap('saved', latestSummary.id, latestSummary.name);
    } else {
      await loadMap('malioboro', 'malioboro_preset', 'Koridor Malioboro Yogyakarta');
    }
    useUIStore.setState({ currentScreen: 'game', isMapHubOpen: false });
    if (onSuccess) onSuccess();
  };

  const handleOpenLibrary = () => {
    proceduralAudio.playTaptic('light');
    loginAsGuest();
    openMapHub();
    if (onSuccess) onSuccess();
  };

  const handleOpenStandaloneCad = () => {
    proceduralAudio.playTaptic('medium');
    setShowCustomBuildingStudio(true);
  };

  const handleFileImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setIsImporting(true);
    proceduralAudio.playTaptic('light');
    loginAsGuest();

    try {
      const curEngine = engine || useUIStore.getState().engine;
      if (!curEngine) {
        await loadMap('empty', 'empty_map', 'Kanvas Impor');
      }
      const targetEngine = engine || useUIStore.getState().engine;
      if (targetEngine) {
        const res = await GeoJSONImporter.importFromFile(file, targetEngine);
        showSnackbar({
          variant: 'success',
          title: 'Peta Berhasil Diimpor',
          detail: `+${res.roadsCount} Jalan • +${res.buildingsCount} Gedung`,
        });
      }
      useUIStore.setState({ currentScreen: 'game', isMapHubOpen: false });
      if (onSuccess) onSuccess();
    } catch (err: any) {
      showSnackbar({
        variant: 'warning',
        title: 'Gagal Mengimpor',
        detail: err?.message || 'Format tidak valid',
      });
    } finally {
      setIsImporting(false);
      if (e.target) e.target.value = '';
    }
  };

  const toggleAudio = () => {
    const nextMuted = !isAudioMuted;
    setIsAudioMuted(nextMuted);
    proceduralAudio.setMuted(nextMuted);
  };

  return (
    <main
      className="auth-root-container"
      aria-label="Gerbang Masuk Arscity"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 70,
        width: '100vw',
        height: '100vh',
        overflow: 'hidden',
        background: 'linear-gradient(155deg, #DBF2FC 0%, #F0F9FE 52%, #D8F0FA 100%)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        padding: '24px',
        boxSizing: 'border-box',
        userSelect: 'none',
        fontFamily: "'Plus Jakarta Sans', system-ui, -apple-system, sans-serif",
      }}
    >
      {/* 1. Latar Belakang Penuh Peta CAD Masterplan, Kontur Bukit, Kavling Miring & Perempatan Jalan */}
      <svg
        className="fixed inset-0 pointer-events-none"
        style={{ width: '100vw', height: '100vh' }}
        viewBox="0 0 1440 900"
        preserveAspectRatio="xMidYMid slice"
        xmlns="http://www.w3.org/2000/svg"
        aria-hidden="true"
      >
          <defs>
            <pattern id="loginCadGridMinor" width="48" height="48" patternUnits="userSpaceOnUse">
              <path d="M 48 0 L 0 0 0 48" fill="none" stroke="rgba(10, 46, 91, 0.05)" strokeWidth="0.7" />
            </pattern>
            <pattern id="loginCadGridMajor" width="240" height="240" patternUnits="userSpaceOnUse">
              <rect width="240" height="240" fill="url(#loginCadGridMinor)" />
              <path d="M 240 0 L 0 0 0 240" fill="none" stroke="rgba(10, 46, 91, 0.09)" strokeWidth="0.9" />
            </pattern>
          </defs>

          <rect x="0" y="0" width="1440" height="900" fill="url(#loginCadGridMajor)" />

          {/* Garis Sumbu Proyeksi Ortogonal & Diagonal */}
          <g fill="none" stroke="rgba(10, 46, 91, 0.10)" strokeWidth="1" strokeDasharray="16 6 2 6">
            <line x1="0" y1="108" x2="1440" y2="108" />
            <line x1="0" y1="794" x2="1440" y2="794" />
            <line x1="92" y1="0" x2="92" y2="900" />
            <line x1="1348" y1="0" x2="1348" y2="900" />
            <line x1="-60" y1="260" x2="1500" y2="-40" />
            <line x1="-60" y1="920" x2="1500" y2="620" />
            <line x1="160" y1="-40" x2="1380" y2="940" />
            <line x1="1320" y1="-40" x2="100" y2="940" />
          </g>

          {/* Kontur Topografi Bukit Kiri, Atas, & Teras Sungai Kanan */}
          <g fill="none" stroke="rgba(10, 46, 91, 0.10)" strokeWidth="1">
            {/* Punggung Bukit Kiri */}
            <path d="M -80 150 C 90 110, 210 210, 180 350 C 150 480, 20 550, -80 610" />
            <path d="M -80 185 C 70 155, 175 235, 148 352 C 122 460, 15 515, -80 570" />
            <path d="M -80 220 C 48 198, 138 260, 118 355 C 96 442, 8 482, -80 528" />
            <path d="M -80 258 C 28 242, 102 285, 86 356 C 72 422, 4 452, -80 486" />
            <path d="M -80 296 C 12 286, 68 310, 56 356 C 46 398, 0 420, -80 444" />

            {/* Kontur Puncak Atas Tengah-Kanan */}
            <path d="M 300 -40 C 380 85, 590 105, 760 40 C 940 -25, 1110 120, 1320 40 C 1410 5, 1465 30, 1510 -15" />
            <path d="M 350 -40 C 420 58, 595 75, 755 18 C 920 -40, 1090 88, 1295 16" strokeDasharray="6 4" />
            <path d="M 1180 120 C 1270 155, 1385 130, 1510 225" />
            <path d="M 1215 162 C 1295 198, 1390 175, 1510 265" />
            <path d="M 1255 204 C 1320 236, 1405 220, 1510 302" />

            {/* Kontur Lembah Sungai & Teras Kanan Bawah */}
            <path d="M 980 940 C 1070 810, 1210 740, 1320 640 C 1385 580, 1435 555, 1510 535" />
            <path d="M 1030 940 C 1115 825, 1245 765, 1345 672 C 1405 616, 1445 595, 1510 578" />
            <path d="M 1085 940 C 1160 842, 1275 795, 1370 710 C 1425 660, 1455 640, 1510 622" />
            <path d="M 1145 940 C 1215 860, 1310 825, 1400 752 C 1445 715, 1470 692, 1510 676" />

            {/* Kontur Bukit Bawah Tengah & Kiri Bawah */}
            <path d="M 380 940 C 480 825, 650 810, 810 875 C 910 915, 965 890, 1020 940" />
            <path d="M 435 940 C 520 855, 660 842, 795 896" strokeDasharray="5 4" />
          </g>

          {/* Jaringan Kavling Kota Miring (Tilted Urban Parcel Grid) */}
          <g fill="none" stroke="rgba(10, 46, 91, 0.10)" strokeWidth="0.9">
            {PARCEL_CLUSTERS.map((cl, idx) => (
              <g key={`pcl-${idx}`} transform={`translate(${cl.x}, ${cl.y}) rotate(${cl.rot})`}>
                {Array.from({ length: cl.rows }, (_, r) =>
                  Array.from({ length: cl.cols }, (_, c) => {
                    const px = c * 46;
                    const py = r * 34;
                    return (
                      <g key={`lot-${r}-${c}`}>
                        <rect x={px} y={py} width="42" height="30" />
                        <rect x={px + 6} y={py + 5} width="30" height="20" strokeDasharray="3 2" strokeOpacity="0.7" />
                      </g>
                    );
                  })
                )}
              </g>
            ))}
          </g>

          {/* Perempatan Jalan Raya dengan Marka & Zebra Cross (Tampak Jelas di Zona Luar Kartu) */}
          <g fill="none" stroke="rgba(10, 46, 91, 0.12)" strokeWidth="1.1">
            {/* Perempatan Kiri Bawah (210, 794) */}
            <g>
              {/* Lajur Horizontal & Vertikal */}
              <line x1="-20" y1="774" x2="180" y2="774" />
              <line x1="-20" y1="814" x2="180" y2="814" />
              <line x1="240" y1="774" x2="540" y2="774" />
              <line x1="240" y1="814" x2="540" y2="814" />
              <line x1="190" y1="540" x2="190" y2="764" />
              <line x1="230" y1="540" x2="230" y2="764" />
              <line x1="190" y1="824" x2="190" y2="920" />
              <line x1="230" y1="824" x2="230" y2="920" />
              {/* Sudut Fillet Trotoar */}
              <path d="M 180 774 Q 190 774, 190 764" />
              <path d="M 240 774 Q 230 774, 230 764" />
              <path d="M 180 814 Q 190 814, 190 824" />
              <path d="M 240 814 Q 230 814, 230 824" />
              {/* Marka Lajur Putus-Putus */}
              <line x1="-10" y1="794" x2="164" y2="794" strokeDasharray="12 8" />
              <line x1="256" y1="794" x2="530" y2="794" strokeDasharray="12 8" />
              <line x1="210" y1="540" x2="210" y2="748" strokeDasharray="12 8" />
              <line x1="210" y1="840" x2="210" y2="920" strokeDasharray="12 8" />
              {/* Zebra Cross Perempatan */}
              {CROSSWALK_OFFSETS.map((off) => (
                <g key={`cw-bl-${off}`} strokeWidth="2.2" strokeOpacity="0.8">
                  <line x1={168} y1={794 + off} x2={178} y2={794 + off} />
                  <line x1={242} y1={794 + off} x2={252} y2={794 + off} />
                  <line x1={210 + off} y1={752} x2={210 + off} y2={762} />
                  <line x1={210 + off} y1={826} x2={210 + off} y2={836} />
                </g>
              ))}
            </g>

            {/* Perempatan Atas Kanan (1195, 108) */}
            <g>
              <line x1="880" y1="88" x2="1165" y2="88" />
              <line x1="880" y1="128" x2="1165" y2="128" />
              <line x1="1225" y1="88" x2="1460" y2="88" />
              <line x1="1225" y1="128" x2="1460" y2="128" />
              <line x1="1175" y1="-20" x2="1175" y2="78" />
              <line x1="1215" y1="-20" x2="1215" y2="78" />
              <line x1="1175" y1="138" x2="1175" y2="390" />
              <line x1="1215" y1="138" x2="1215" y2="390" />
              <path d="M 1165 88 Q 1175 88, 1175 78" />
              <path d="M 1225 88 Q 1215 88, 1215 78" />
              <path d="M 1165 128 Q 1175 128, 1175 138" />
              <path d="M 1225 128 Q 1215 128, 1215 138" />
              <line x1="880" y1="108" x2="1148" y2="108" strokeDasharray="12 8" />
              <line x1="1242" y1="108" x2="1460" y2="108" strokeDasharray="12 8" />
              <line x1="1195" y1="-20" x2="1195" y2="62" strokeDasharray="12 8" />
              <line x1="1195" y1="154" x2="1195" y2="390" strokeDasharray="12 8" />
              {CROSSWALK_OFFSETS.map((off) => (
                <g key={`cw-tr-${off}`} strokeWidth="2.2" strokeOpacity="0.8">
                  <line x1={1152} y1={108 + off} x2={1162} y2={108 + off} />
                  <line x1={1228} y1={108 + off} x2={1238} y2={108 + off} />
                  <line x1={1195 + off} y1={66} x2={1195 + off} y2={76} />
                  <line x1={1195 + off} y1={140} x2={1195 + off} y2={150} />
                </g>
              ))}
            </g>

            {/* Koridor Penghubung Kanan & Kiri Luar */}
            <line x1="1328" y1="360" x2="1328" y2="920" />
            <line x1="1364" y1="360" x2="1364" y2="920" />
            <line x1="1346" y1="360" x2="1346" y2="920" strokeDasharray="10 7" />
            <line x1="56" y1="-20" x2="56" y2="410" />
            <line x1="88" y1="-20" x2="88" y2="410" />
            <line x1="72" y1="-20" x2="72" y2="410" strokeDasharray="10 7" />
          </g>

          {/* Simbol Titik Ukur Geodesi (+) & Label Elevasi Kontur */}
          <g
            fill="none"
            stroke="rgba(10, 46, 91, 0.14)"
            strokeWidth="1"
            fontFamily="'JetBrains Mono', monospace"
            fontSize="8"
            fontWeight="600"
          >
            {OUTER_GEODETIC_MARKS.map((bm) => (
              <g key={bm.code} transform={`translate(${bm.x}, ${bm.y})`}>
                <circle cx="0" cy="0" r="5" />
                <line x1="-10" y1="0" x2="10" y2="0" />
                <line x1="0" y1="-10" x2="0" y2="10" />
                <text x="8" y="-6" fill="rgba(10, 46, 91, 0.18)" stroke="none">
                  {bm.code}
                </text>
              </g>
            ))}
            <text x="28" y="218" fill="rgba(10, 46, 91, 0.16)" stroke="none">+24.0m</text>
            <text x="36" y="348" fill="rgba(10, 46, 91, 0.16)" stroke="none">+18.5m</text>
            <text x="1256" y="182" fill="rgba(10, 46, 91, 0.16)" stroke="none">+21.0m</text>
            <text x="1134" y="832" fill="rgba(10, 46, 91, 0.16)" stroke="none">+12.0m</text>
          </g>
      </svg>

      {/* Tombol Suara Kapsul Kaca 3D Pastel */}
      <button
        onClick={toggleAudio}
        style={{
          position: 'absolute',
          top: '20px',
          right: '24px',
          zIndex: 40,
          display: 'flex',
          alignItems: 'center',
          gap: '8px',
          padding: '8px 18px',
          fontSize: '12px',
          fontWeight: 700,
        }}
        className="btn-3d-pastel-navy-sm"
        title={isAudioMuted ? 'Suara disenyapkan (Klik untuk mengaktifkan)' : 'Suara aktif (Klik untuk menyenyapkan)'}
        aria-label="Pengaturan Suara"
      >
        {isAudioMuted ? <VolumeX size={15} strokeWidth={2} /> : <Volume2 size={15} strokeWidth={2} />}
        <span>{isAudioMuted ? 'Senyap' : 'Suara Aktif'}</span>
      </button>

      {/* 2. Kartu Kaca Utama Pastel (Main Frosted Glass Container) */}
      <div
        className="relative z-10 w-full max-w-[1180px] min-h-[590px] max-h-[92vh] rounded-[36px] overflow-hidden grid grid-cols-1 lg:grid-cols-12"
        style={{
          background: 'linear-gradient(135deg, rgba(255, 255, 255, 0.94) 0%, rgba(226, 245, 254, 0.88) 100%)',
          backdropFilter: 'blur(28px) saturate(180%)',
          WebkitBackdropFilter: 'blur(28px) saturate(180%)',
          border: '2px solid rgba(255, 255, 255, 0.95)',
          boxShadow: '0 32px 75px rgba(7, 45, 89, 0.14), 0 4px 16px rgba(7, 45, 89, 0.05), inset 0 1px 0 #FFFFFF',
        }}
      >
        {/* 3. KOLOM KIRI: Brand Header, Tipografi, CTA 3D Pastel & Panel Proyek Kota */}
        <div className="lg:col-span-6 p-8 sm:p-10 lg:p-12 flex flex-col justify-between z-20">
          <div>
            {/* Logo Vektor Arscity */}
            <div className="mb-7">
              <ArscityLogo size={36} showText={true} variant="light" textColor="#072D59" />
            </div>

            {/* Tipografi Utama */}
            <h1
              className="font-extrabold tracking-tight leading-[1.12] mb-3"
              style={{
                fontFamily: "'Plus Jakarta Sans', sans-serif",
                fontSize: 'clamp(32px, 3.5vw, 46px)',
                color: '#072D59',
              }}
            >
              Rancang Kota Impian <br />
              di <span style={{ color: '#FD6E8E' }}>ARSCITY</span>
            </h1>

            <p
              className="text-sm font-medium leading-relaxed max-w-md mb-7"
              style={{ color: '#1E4673' }}
            >
              Sandbox arsitektur dan tata kota tropis: rancang jaringan jalan, tata bangunan publik dan hunian, lalu jelajahi kotamu dalam skala manusia nyata.
            </p>

            {/* Tombol Utama Bergaya 3D Pastel Crimson Pink */}
            <div className="mb-6">
              <button
                type="button"
                onClick={handleStartPlay}
                className="group inline-flex items-center justify-center gap-3.5 px-8 py-3.5 rounded-full font-extrabold text-base tracking-wide cursor-pointer transition-all active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#072D59] hover:brightness-103"
                style={{
                  background: '#FD6E8E',
                  color: '#072D59',
                  border: '2.5px solid #072D59',
                  boxShadow: '2px 2px 0px #072D59',
                }}
              >
                <span>Buat Kota Baru</span>
                <ArrowRight className="w-5 h-5 stroke-[2.5] transition-transform duration-200 group-hover:translate-x-1" />
              </button>
            </div>
          </div>

          {/* Panel Kontrol Proyek: Kartu Lanjutkan & Alat Studio Sekunder 3D Pastel */}
          <div className="flex flex-col gap-3">
            {/* Kartu Lanjutkan Pembangunan 3D Pastel */}
            <button
              type="button"
              onClick={handleContinueLast}
              className="btn-3d-pastel-navy-card w-full p-4 rounded-2xl text-left flex items-center justify-between gap-4 group"
            >
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2 mb-1">
                  <RotateCcw className="w-3.5 h-3.5 text-[#FD6E8E]" />
                  <span
                    className="text-[11px] font-bold uppercase tracking-wider"
                    style={{ color: '#FD6E8E' }}
                  >
                    Lanjutkan Pembangunan
                  </span>
                </div>
                <div className="text-sm font-bold truncate text-[#FFFFFF]" style={{ color: '#DBF2FC' }}>
                  {latestSummary.name}
                </div>
                <div className="flex flex-wrap items-center gap-3 mt-1.5 text-[11px] font-medium" style={{ color: 'rgba(219, 242, 252, 0.85)' }}>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Building2 className="w-3.5 h-3.5 text-[#FD6E8E]" />
                    {latestSummary.buildingCount} Bangunan
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Route className="w-3.5 h-3.5 text-[#FD6E8E]" />
                    {latestSummary.roadLengthKm.toFixed(2)} km Jalan
                  </span>
                  <span className="inline-flex items-center gap-1 tabular-nums">
                    <Clock className="w-3.5 h-3.5 text-[#FD6E8E]" />
                    {formatWibClock(latestSummary.timeOfDay)}
                  </span>
                </div>
              </div>
              <div
                className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 transition-transform group-hover:translate-x-0.5"
                style={{
                  background: 'rgba(219, 242, 252, 0.16)',
                  color: '#DBF2FC',
                  border: '1.5px solid rgba(219, 242, 252, 0.35)',
                  boxShadow: '2px 2px 0px #8CD3F5',
                }}
              >
                <ArrowRight className="w-4 h-4" />
              </div>
            </button>

            {/* Tiga Tombol Aksi Studio Bergaya Ubin 3D Pastel */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <button
                type="button"
                onClick={handleOpenLibrary}
                className="p-3 rounded-2xl text-left cursor-pointer transition-all flex items-center gap-2.5 active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#072D59] hover:brightness-98"
                style={{
                  background: '#FFFFFF',
                  border: '2px solid #072D59',
                  boxShadow: '2px 2px 0px #072D59',
                  color: '#072D59',
                }}
              >
                <FolderOpen className="w-4 h-4 shrink-0 text-[#FD6E8E]" strokeWidth={2.2} />
                <span className="font-bold text-xs leading-tight">Buka Peta Tersimpan</span>
              </button>

              <button
                type="button"
                onClick={handleOpenStandaloneCad}
                className="p-3 rounded-2xl text-left cursor-pointer transition-all flex items-center gap-2.5 active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#072D59] hover:brightness-98"
                style={{
                  background: '#FFFFFF',
                  border: '2px solid #072D59',
                  boxShadow: '2px 2px 0px #072D59',
                  color: '#072D59',
                }}
              >
                <Compass className="w-4 h-4 shrink-0 text-[#FD6E8E]" strokeWidth={2.2} />
                <span className="font-bold text-xs leading-tight">Studio CAD Mandiri</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={isImporting}
                className="p-3 rounded-2xl text-left cursor-pointer transition-all flex items-center gap-2.5 active:translate-x-[1px] active:translate-y-[1px] active:shadow-[1px_1px_0px_#072D59] hover:brightness-98"
                style={{
                  background: '#FFFFFF',
                  border: '2px solid #072D59',
                  boxShadow: '2px 2px 0px #072D59',
                  color: '#072D59',
                }}
              >
                <Upload className="w-4 h-4 shrink-0 text-[#FD6E8E]" strokeWidth={2.2} />
                <span className="font-bold text-xs leading-tight">
                  {isImporting ? 'Mengimpor...' : 'Impor Peta'}
                </span>
              </button>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".geojson,.json,.arscity"
              style={{ display: 'none' }}
              onChange={handleFileImport}
            />
          </div>
        </div>

        {/* 4. KOLOM KANAN: Garis Arsitektur Minimalis & Kartu Masterplan */}
        <div className="lg:col-span-6 hidden lg:flex items-stretch justify-center overflow-hidden">
          <ArchitecturalVectorDiorama />
        </div>
      </div>
    </main>
  );
};

export default LoginPage;
