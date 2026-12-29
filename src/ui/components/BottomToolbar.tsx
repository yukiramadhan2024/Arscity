import React, { useEffect, useState } from 'react';
import * as THREE from 'three';
import { motion, AnimatePresence } from 'framer-motion';
import { SPRING_TACTILE, SPRING_SHEET, APPLE_PRESS, APPLE_HOVER } from '../motion/appleSprings';
import { proceduralAudio } from '../../audio/ProceduralAudio';
import { useUIStore, MainToolType } from '../state/useUIStore';
import {
  MousePointer,
  Route,
  LayoutGrid,
  Building2,
  Trees,
  SlidersHorizontal,
  Undo2,
  Redo2,
  Search,
  RotateCw,
  X,
  Home,
  Coffee,
  ShoppingBag,
  GraduationCap,
  Hotel,
  PenTool,
  Minus,
  Plus,
  Spline,
  Sparkles,
  Droplets,
  Flower2,
  Grid,
  Waves,
  CircleDot,
  Droplet,
  Sun,
  Wind,
  CheckCircle2,
  Scissors,
  Ruler,
  LucideIcon,
  ShieldCheck,
  HeartPulse,
  Factory,
  Bus,
  MapPin,
  Zap,
  Church,
  Trash2,
  ChevronUp,
  ChevronDown,
  Star,
  Clock,
  Layers,
  RefreshCw,
  TrainFront
} from 'lucide-react';
import { ProceduralTextureGen } from '../../materials/ProceduralTextureGen';
import { BuildingCatalogRegistry, BuildingCategory, BuildingCatalogItem } from '../../buildings/BuildingCatalogRegistry';
import { BuildingThumbnailRenderer } from '../../buildings/BuildingThumbnailRenderer';
import { ROAD_PROFILES, ROAD_ELEVATION_LEVELS, RoadType } from '../../roads/RoadTypes';
import {
  ZONE_RULES,
  ZoneType,
  DistrictTopology,
  LotDensityMode,
  ParkingPolicyMode,
  ZoneDrawMode,
  BlockSizeMode,
} from '../../zones/ZoneTypes';
import { AutoZoningService } from '../../zones/AutoZoningService';
import { LandscapeType } from '../../world/LandscapeManager';
import { LandscapeSubToolbar } from './LandscapeSubToolbar';
import {
  TerraformSubToolbar,
  TERRAFORM_BRUSH_MODES,
  GEOGRAPHIC_PRESET_BUTTONS,
  ATMOSPHERE_PRESET_BUTTONS,
  MAP_EXPANSION_SIZES,
} from './TerraformSubToolbar';
import { MAIN_TOOLS_I18N } from '../constants/i18n';

export {
  TERRAFORM_BRUSH_MODES,
  GEOGRAPHIC_PRESET_BUTTONS,
  ATMOSPHERE_PRESET_BUTTONS,
  MAP_EXPANSION_SIZES,
};

interface ToolItem {
  id: MainToolType;
  label: string;
  icon: LucideIcon;
  hotkey: string;
}

const TOOLS: ToolItem[] = [
  { id: 'select', label: MAIN_TOOLS_I18N.select.label, icon: MousePointer, hotkey: '1' },
  { id: 'road', label: MAIN_TOOLS_I18N.road.label, icon: Route, hotkey: '2' },
  { id: 'zone', label: MAIN_TOOLS_I18N.zone.label, icon: LayoutGrid, hotkey: '3' },
  { id: 'build', label: MAIN_TOOLS_I18N.build.label, icon: Building2, hotkey: '4' },
  { id: 'nature', label: MAIN_TOOLS_I18N.nature.label, icon: Trees, hotkey: '5' },
  { id: 'terraform', label: MAIN_TOOLS_I18N.terraform.label, icon: Waves, hotkey: '6' },
  { id: 'demolish', label: MAIN_TOOLS_I18N.demolish.label, icon: Trash2, hotkey: '7' },
  { id: 'analyze', label: MAIN_TOOLS_I18N.analyze.label, icon: SlidersHorizontal, hotkey: '8' },
];




const LANDSCAPE_ITEMS: Array<{ type: LandscapeType; label: string; icon: LucideIcon }> = [
  { type: 'grass_garden', label: 'Taman Rumput', icon: Flower2 },
  { type: 'paving_block', label: 'Paving Block', icon: Grid },
  { type: 'shade_tree', label: 'Pohon Peneduh', icon: Trees },
  { type: 'river_segment', label: 'Sungai & Talud', icon: Waves },
  { type: 'retention_pond', label: 'Kolam Retensi', icon: Droplet },
  { type: 'bioswale_channel', label: 'Bioswale', icon: Spline },
  { type: 'well', label: 'Sumur Resapan', icon: Droplets },
  { type: 'biopore', label: 'Biopori', icon: CircleDot }
];

export const BottomToolbar: React.FC = React.memo(() => {
  const engine = useUIStore((s) => s.engine);
  const activeTool = useUIStore((s) => s.activeTool);
  const setActiveTool = useUIStore((s) => s.setActiveTool);
  const canUndo = useUIStore((s) => s.canUndo);
  const canRedo = useUIStore((s) => s.canRedo);
  const setCustomBuildingModalOpen = useUIStore((s) => s.setCustomBuildingModalOpen);
  const setShowCustomBuildingStudio = useUIStore((s) => s.setShowCustomBuildingStudio);
  const districtTopology = useUIStore((s) => s.districtTopology);
  const setDistrictTopology = useUIStore((s) => s.setDistrictTopology);
  const lotDensity = useUIStore((s) => s.lotDensity);
  const setLotDensity = useUIStore((s) => s.setLotDensity);
  const parkingPolicy = useUIStore((s) => s.parkingPolicy);
  const setParkingPolicy = useUIStore((s) => s.setParkingPolicy);
  const zoneDrawingMode = useUIStore((s) => s.zoneDrawingMode);
  const setZoneDrawingMode = useUIStore((s) => s.setZoneDrawingMode);
  const blockSize = useUIStore((s) => s.blockSize);
  const setBlockSize = useUIStore((s) => s.setBlockSize);
  const isCanvasDragging = useUIStore((s) => s.isCanvasDragging);
  const recentBuildingKeys = useUIStore((s) => s.recentBuildingKeys);
  const recordRecentBuilding = useUIStore((s) => s.recordRecentBuilding);
  const favoriteBuildingKeys = useUIStore((s) => s.favoriteBuildingKeys);
  const toggleFavoriteBuilding = useUIStore((s) => s.toggleFavoriteBuilding);
  const brtTransitEnabled = useUIStore((s) => s.brtTransitEnabled);
  const setBrtTransitEnabled = useUIStore((s) => s.setBrtTransitEnabled);
  const isPlacingBrtHalte = useUIStore((s) => s.isPlacingBrtHalte);
  const setIsPlacingBrtHalte = useUIStore((s) => s.setIsPlacingBrtHalte);
  const roadElevationOffset = useUIStore((s) => s.roadElevationOffset);
  const setRoadElevationOffset = useUIStore((s) => s.setRoadElevationOffset);
  const isRoundaboutMode = useUIStore((s) => s.isRoundaboutMode);
  const setIsRoundaboutMode = useUIStore((s) => s.setIsRoundaboutMode);
  const isRailMode = useUIStore((s) => s.isRailMode);
  const setIsRailMode = useUIStore((s) => s.setIsRailMode);
  const railElevationMode = useUIStore((s) => s.railElevationMode);
  const setRailElevationMode = useUIStore((s) => s.setRailElevationMode);
  const railSubMode = useUIStore((s) => s.railSubMode);
  const setRailSubMode = useUIStore((s) => s.setRailSubMode);
  const railTrainCount = useUIStore((s) => s.railTrainCount);
  const followingTrainId = useUIStore((s) => s.followingTrainId);
  const setFollowingTrainId = useUIStore((s) => s.setFollowingTrainId);

  // Building Catalog Sub-tier state
  const [activeCategory, setActiveCategory] = useState<'all' | 'recent' | 'favorites' | BuildingCategory>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [selectedBuildingKey, setSelectedBuildingKey] = useState<string>('joglo');
  const [, setThumbRevision] = useState<number>(0);

  // Road Sub-tier state
  const [roadType, setRoadType] = useState<RoadType>('collector');
  const [roadDrawMode, setRoadDrawMode] = useState<'straight' | 'bezier'>('straight');

  // Zone Sub-tier state
  const [hoveredToolIndex, setHoveredToolIndex] = useState<number | null>(null);
  const [activeZone, setActiveZone] = useState<ZoneType>('residential');
  const [activeLotSize, setActiveLotSize] = useState<string>('15×20m');
  const [isZoneParamsCollapsed, setIsZoneParamsCollapsed] = useState<boolean>(false);

  useEffect(() => {
    const mapByDensity: Record<string, string> = {
      compact: '',
      roomy: '15×20m',
      spacious: '',
    };
    setActiveLotSize(mapByDensity[lotDensity] ?? '');
  }, [lotDensity]);

  const handleLotSizeChange = (w: number, l: number, label: string) => {
    setActiveLotSize(label);
    engine?.zoneTool.setLotSize(w, l);
  };

  // Landscape Sub-tier state
  const [activeLandscape, setActiveLandscape] = useState<LandscapeType>('grass_garden');

  const allBuildings = BuildingCatalogRegistry.getAllBuildings();
  const totalCount = allBuildings.length;

  const categories: Array<{ id: 'all' | 'recent' | 'favorites' | BuildingCategory; label: string; icon: React.ElementType }> = [
    { id: 'all', label: 'Semua', icon: LayoutGrid },
    { id: 'favorites', label: 'Favorit', icon: Star },
    { id: 'recent', label: 'Baru Dipakai', icon: Clock },
    { id: 'hunian', label: 'Hunian', icon: Home },
    { id: 'pemerintahan_keamanan', label: 'Pemerintahan', icon: ShieldCheck },
    { id: 'pendidikan', label: 'Pendidikan', icon: GraduationCap },
    { id: 'kesehatan', label: 'Kesehatan', icon: HeartPulse },
    { id: 'perdagangan_jasa', label: 'Perdagangan & Jasa', icon: ShoppingBag },
    { id: 'industri_logistik', label: 'Industri & Logistik', icon: Factory },
    { id: 'transportasi', label: 'Transportasi', icon: Bus },
    { id: 'utilitas', label: 'Utilitas', icon: Zap },
    { id: 'ibadah_budaya', label: 'Ibadah & Budaya', icon: Church },
    { id: 'rekreasi_terbuka', label: 'Rekreasi & Terbuka', icon: Trees },
  ];

  const categoryBuildings =
    activeCategory === 'recent'
      ? recentBuildingKeys
          .map((k) => BuildingCatalogRegistry.getBuilding(k))
          .filter((b): b is BuildingCatalogItem => Boolean(b))
      : activeCategory === 'favorites'
        ? favoriteBuildingKeys
            .map((k) => BuildingCatalogRegistry.getBuilding(k))
            .filter((b): b is BuildingCatalogItem => Boolean(b))
        : BuildingCatalogRegistry.getBuildingsByCategory(activeCategory);
  const filteredBuildings = categoryBuildings.filter((item) => {
    const matchesSearch =
      searchQuery.trim() === '' ||
      item.name.toLowerCase().includes(searchQuery.toLowerCase()) ||
      item.id.toLowerCase().includes(searchQuery.toLowerCase());
    return matchesSearch;
  });

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const defaultIds = BuildingCatalogRegistry.getBuildingsByCategory('all')
      .slice(0, 12)
      .map((b) => b.id);
    if (defaultIds.length === 0) return;

    const timer = window.setTimeout(() => {
      BuildingThumbnailRenderer.enqueue(defaultIds, false);
    }, 400);

    return () => {
      window.clearTimeout(timer);
    };
  }, []);

  useEffect(() => {
    if (activeTool !== 'build') return;
    const unsubscribe = BuildingThumbnailRenderer.subscribe(() => {
      setThumbRevision((v) => v + 1);
    });
    const visibleIds = filteredBuildings.slice(0, 36).map((b) => b.id);
    BuildingThumbnailRenderer.enqueue(visibleIds, true);
    return unsubscribe;
  }, [activeTool, activeCategory, searchQuery]);


  const handleSelectBuildingItem = (item: BuildingCatalogItem) => {
    setSelectedBuildingKey(item.id);
    recordRecentBuilding(item.id);
    engine?.buildingTool.setPreset(item.id);
  };

  const handleRotateBuilding = () => {
    engine?.buildingTool.rotate();
  };

  const handleRoadTypeSelect = (t: RoadType) => {
    setRoadType(t);
    engine?.roadTool.setRoadType(t);
  };

  const handleRoadDrawModeSelect = (m: 'straight' | 'bezier') => {
    setRoadDrawMode(m);
    engine?.roadTool.setDrawMode(m);
  };

  const handleZoneSelect = (z: ZoneType) => {
    setActiveZone(z);
    engine?.zoneTool.setZoneType(z);
  };

  const handleLandscapeSelect = (l: LandscapeType) => {
    setActiveLandscape(l);
    engine?.landscapeTool.setType(l);
  };

  const handleUndo = () => {
    engine?.commandManager.undo();
  };

  const handleRedo = () => {
    engine?.commandManager.redo();
  };

  return (
    <div
      className={isCanvasDragging ? '' : 'interactive'}
      data-hud-ghost={isCanvasDragging ? 'true' : 'false'}
      style={{
        position: 'absolute',
        bottom: '20px',
        left: '50%',
        transform: 'translateX(-50%)',
        display: 'flex',
        flexDirection: 'column',
        alignItems: 'center',
        zIndex: 'var(--z-hud)' as any,
        userSelect: 'none',
        pointerEvents: isCanvasDragging ? 'none' : 'auto'
      }}
    >
      {/* Tier 1: Main Dock (Navy Blue Structural Capsule + Crimson Pink Active Pill) */}
      <div
        className="arscity-navy-panel arscity-hud-panel"
        onMouseLeave={() => setHoveredToolIndex(null)}
        style={{
          position: 'relative',
          display: 'flex',
          alignItems: 'center',
          gap: '6px',
          padding: '6px 14px',
          borderRadius: 'var(--radius-capsule)',
          zIndex: 'var(--z-hud)' as any,
          pointerEvents: isCanvasDragging ? 'none' : 'auto',
          opacity: isCanvasDragging ? 0.12 : 1,
          transition: 'opacity 150ms ease'
        }}
      >
        {TOOLS.map((tool, index) => {
          const Icon = tool.icon;
          const isActive = activeTool === tool.id;

          return (
            <motion.button
              key={tool.id}
              whileHover={{ scale: 1.05 }}
              whileTap={{ scale: 0.95 }}
              transition={SPRING_TACTILE}
              onPointerDown={() => proceduralAudio.playTaptic('light')}
              onClick={() => {
                if (activeTool === tool.id && tool.id !== 'select') {
                  setActiveTool('select');
                } else {
                  setActiveTool(tool.id);
                }
              }}
              style={{
                position: 'relative',
                display: 'flex',
                flexDirection: 'column',
                alignItems: 'center',
                justifyContent: 'center',
                gap: '3px',
                padding: '6px 16px',
                borderRadius: '9999px',
                border: 'none',
                background: 'transparent',
                color: isActive ? 'var(--on-accent)' : 'var(--label-on-navy)',
                cursor: 'pointer',
                minWidth: '58px',
                zIndex: 1
              }}
              title={`${tool.label} (${tool.hotkey})`}
              aria-label={tool.label}
            >
              {isActive && (
                <motion.div
                  layoutId="bottom-dock-active-pill"
                  layout="position"
                  transition={SPRING_TACTILE}
                  style={{
                    position: 'absolute',
                    inset: 0,
                    borderRadius: '9999px',
                    background: '#FD6E8E',
                    border: '1px solid rgba(7, 26, 56, 0.28)',
                    boxShadow: '0 4px 14px rgba(3, 10, 24, 0.34)',
                    zIndex: -1
                  }}
                />
              )}
              <Icon size={18} strokeWidth={isActive ? 2.5 : 1.75} style={{ color: isActive ? '#072D59' : 'currentColor' }} />
              <span
                style={{
                  fontSize: '11px',
                  fontWeight: isActive ? 800 : 500,
                  whiteSpace: 'nowrap',
                  letterSpacing: '-0.01em',
                  color: isActive ? '#072D59' : 'currentColor'
                }}
              >
                {tool.label}
              </span>
            </motion.button>
          );
        })}

        {/* Undo / Redo */}
        <div style={{ display: 'flex', alignItems: 'center', gap: '2px' }}>
          <motion.button
            whileTap={canUndo ? { scale: 0.92 } : undefined}
            whileHover={canUndo ? { scale: 1.08 } : undefined}
            onPointerDown={() => {
              if (canUndo) proceduralAudio.playTaptic('light');
            }}
            disabled={!canUndo}
            onClick={handleUndo}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              background: 'transparent',
              border: 'none',
              color: 'var(--label-on-navy)',
              opacity: canUndo ? 1 : 0.35,
              cursor: canUndo ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
            title="Batal (Ctrl + Z)"
            aria-label="Batal"
          >
            <Undo2 size={15} strokeWidth={2} style={{ color: 'currentColor' }} />
          </motion.button>
          <motion.button
            whileTap={canRedo ? { scale: 0.92 } : undefined}
            whileHover={canRedo ? { scale: 1.08 } : undefined}
            onPointerDown={() => {
              if (canRedo) proceduralAudio.playTaptic('light');
            }}
            disabled={!canRedo}
            onClick={handleRedo}
            style={{
              width: '28px',
              height: '28px',
              borderRadius: '50%',
              background: 'transparent',
              border: 'none',
              color: 'var(--label-on-navy)',
              opacity: canRedo ? 1 : 0.35,
              cursor: canRedo ? 'pointer' : 'not-allowed',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center'
            }}
            title="Ulangi (Ctrl + Y)"
            aria-label="Ulangi"
          >
            <Redo2 size={15} strokeWidth={2} style={{ color: 'currentColor' }} />
          </motion.button>
        </div>
      </div>



      {/* Sub-toolbar Container anchored above the dock with absolute positioning */}
      <div
        style={{
          position: 'absolute',
          bottom: 'calc(100% + 10px)',
          left: '50%',
          transform: 'translateX(-50%)',
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          width: 'max-content',
          maxWidth: 'min(920px, calc(100vw - 380px))',
          pointerEvents: 'none',
          zIndex: 'var(--z-hud)' as any
        }}
      >
        <div
          style={{
            pointerEvents: isCanvasDragging ? 'none' : 'auto',
            opacity: isCanvasDragging ? 0.12 : 1,
            transition: 'opacity 150ms ease',
            width: '100%',
            display: 'flex',
            justifyContent: 'center'
          }}
        >
          <AnimatePresence mode="popLayout">
            {/* 2B. 'build' Mode: Full Building Catalog with Category Tabs & Search */}
            {activeTool === 'build' && (
              <motion.div
                key="subtoolbar-build"
                initial={{ opacity: 0, scale: 0.94, y: 16 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.94, y: 16 }}
                transition={SPRING_SHEET}
                style={{
                  transformOrigin: 'bottom center',
                  display: 'flex',
                  flexDirection: 'column',
                  gap: '8px',
                  padding: '10px 14px',
                  borderRadius: '20px',
                  zIndex: 'var(--z-hud)' as any,
                  width: '100%'
                }}
                className="arscity-hud-panel"
              >
                {/* Controls Bar: Tabs, Search, Actions */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '8px', flexWrap: 'wrap' }}>
                  {/* Category Tabs */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto', paddingBottom: '2px' }}>
                    {categories.map((cat) => {
                      const Icon = cat.icon;
                      const isCatActive = activeCategory === cat.id;

                      return (
                        <motion.button
                          key={cat.id}
                          whileTap={{ scale: 0.95 }}
                          onPointerDown={() => proceduralAudio.playTaptic('selection')}
                          onClick={() => setActiveCategory(cat.id)}
                          style={{
                            position: 'relative',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '5px',
                            padding: '4px 10px',
                            borderRadius: '9999px',
                            border: 'none',
                            background: 'transparent',
                            color: isCatActive ? 'var(--on-accent)' : 'var(--label)',
                            fontSize: '11px',
                            fontWeight: isCatActive ? 700 : 500,
                            cursor: 'pointer',
                            whiteSpace: 'nowrap',
                            zIndex: 1
                          }}
                        >
                          {isCatActive && (
                            <motion.div
                              layoutId="activeBuildingCategoryPill"
                              transition={SPRING_TACTILE}
                              style={{
                                position: 'absolute',
                                inset: 0,
                                borderRadius: '9999px',
                                background: '#FD6E8E',
                                border: '1.5px solid #072D59',
                                boxShadow: '0 3px 10px rgba(3, 10, 24, 0.28)',
                                zIndex: -1
                              }}
                            />
                          )}
                          <Icon size={12} strokeWidth={2} style={{ color: isCatActive ? '#072D59' : 'var(--label-secondary)' }} />
                          <span style={{ color: isCatActive ? '#072D59' : 'inherit', fontWeight: isCatActive ? 800 : 500 }}>{cat.label}</span>
                        </motion.button>
                      );
                    })}
                  </div>

                  {/* Search Input & Action Buttons */}
                  <div style={{ display: 'flex', alignItems: 'center', gap: '6px' }}>
                    <div
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '6px',
                        background: 'var(--surface-raised)',
                        border: '1px solid var(--border)',
                        borderRadius: '9999px',
                        padding: '3px 10px'
                      }}
                    >
                      <Search size={13} style={{ color: 'var(--label-secondary)' }} />
                      <input
                        type="text"
                        placeholder="Cari gedung..."
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        style={{
                          background: 'transparent',
                          border: 'none',
                          outline: 'none',
                          color: 'var(--label)',
                          fontSize: '11px',
                          width: '100px'
                        }}
                      />
                      {searchQuery && (
                        <button
                          onClick={() => setSearchQuery('')}
                          style={{ background: 'transparent', border: 'none', color: 'var(--label-secondary)', cursor: 'pointer', padding: 0 }}
                        >
                          <X size={11} />
                        </button>
                      )}
                    </div>

                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      className="arscity-hud-btn"
                      onPointerDown={() => proceduralAudio.playTaptic('light')}
                      onClick={handleRotateBuilding}
                      style={{
                        padding: '4px 10px',
                        borderRadius: '9999px',
                        fontSize: '11px',
                      }}
                      title="Putar Orientasi Bangunan (R)"
                    >
                      <RotateCw size={12} strokeWidth={2.2} />
                      <span>Putar (R)</span>
                    </motion.button>

                    <motion.button
                      whileTap={{ scale: 0.95 }}
                      onPointerDown={() => proceduralAudio.playTaptic('light')}
                      onClick={() => setCustomBuildingModalOpen(true)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '4px',
                        padding: '4px 10px',
                        borderRadius: '9999px',
                        background: '#FD6E8E',
                        border: '1.5px solid #072D59',
                        boxShadow: '0 3px 10px rgba(3, 10, 24, 0.28)',
                        color: '#072D59',
                        fontSize: '11px',
                        fontWeight: 800,
                        cursor: 'pointer'
                      }}
                      title="Studio Rancang Bangunan (Studio CAD)"
                    >
                      <PenTool size={12} strokeWidth={2.2} />
                      <span>+ Rancang</span>
                    </motion.button>

                    <button
                      onClick={() => setActiveTool('select')}
                      onPointerDown={() => proceduralAudio.playTaptic('light')}
                      style={{
                        width: '24px',
                        height: '24px',
                        borderRadius: '50%',
                        background: 'var(--fill-control)',
                        border: 'none',
                        color: 'var(--label-secondary)',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center',
                        cursor: 'pointer'
                      }}
                      title="Tutup Katalog"
                    >
                      <X size={13} />
                    </button>
                  </div>
                </div>

                {/* Buildings Horizontal Card Carousel */}
                <div
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '10px',
                    overflowX: 'auto',
                    padding: '4px 2px',
                    maxHeight: '148px',
                    scrollbarWidth: 'thin'
                  }}
                >
                  {filteredBuildings.length === 0 && (
                    <div
                      style={{
                        padding: '14px 18px',
                        fontSize: '11.5px',
                        color: 'rgba(211, 239, 250, 0.72)',
                        whiteSpace: 'nowrap',
                      }}
                    >
                      {activeCategory === 'favorites'
                        ? 'Belum ada gedung favorit — klik ikon bintang pada kartu gedung.'
                        : activeCategory === 'recent'
                          ? 'Belum ada riwayat gedung yang dipakai.'
                          : 'Tidak ada gedung yang cocok dengan pencarian.'}
                    </div>
                  )}
                  {filteredBuildings.slice(0, 36).map((item) => {
                    const isSelected = selectedBuildingKey === item.id;
                    const isFav = favoriteBuildingKeys.includes(item.id);
                    const thumb = ProceduralTextureGen.getBuildingThumbnail(item.id, item.category, item.name);

                    return (
                      <motion.div
                        key={item.id}
                        whileTap={{ scale: 0.96 }}
                        whileHover={{ scale: 1.02 }}
                        onPointerDown={() => proceduralAudio.playTaptic('light')}
                        onClick={() => handleSelectBuildingItem(item)}
                        style={{
                          position: 'relative',
                          display: 'flex',
                          flexDirection: 'column',
                          flexShrink: 0,
                          width: '136px',
                          padding: '6px',
                          borderRadius: '14px',
                          background: isSelected
                            ? 'rgba(253, 110, 142, 0.16)'
                            : 'rgba(10, 46, 91, 0.48)',
                          border: isSelected
                            ? '1.5px solid #FD6E8E'
                            : '1px solid rgba(211, 239, 250, 0.14)',
                          boxShadow: isSelected
                            ? '0 6px 18px rgba(3, 10, 24, 0.36)'
                            : '0 2px 10px rgba(3, 10, 24, 0.22)',
                          cursor: 'pointer'
                        }}
                        title={item.description}
                      >
                        <button
                          type="button"
                          aria-label={isFav ? `Hapus ${item.name} dari favorit` : `Simpan ${item.name} ke favorit`}
                          onClick={(e) => {
                            e.stopPropagation();
                            proceduralAudio.playTaptic('selection');
                            toggleFavoriteBuilding(item.id);
                          }}
                          style={{
                            position: 'absolute',
                            top: '10px',
                            right: '10px',
                            width: '22px',
                            height: '22px',
                            borderRadius: '9999px',
                            border: '1px solid rgba(211, 239, 250, 0.22)',
                            background: isFav ? '#FD6E8E' : 'rgba(7, 22, 46, 0.72)',
                            color: isFav ? '#072D59' : '#D3EFFA',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center',
                            cursor: 'pointer',
                            padding: 0,
                            zIndex: 2,
                          }}
                        >
                          <Star size={11} strokeWidth={2.2} fill={isFav ? '#072D59' : 'none'} />
                        </button>
                        <div
                          style={{
                            width: '100%',
                            height: '64px',
                            borderRadius: '10px',
                            overflow: 'hidden',
                            marginBottom: '6px',
                            background: 'linear-gradient(160deg, rgba(19, 63, 110, 0.52) 0%, rgba(7, 22, 46, 0.78) 100%)',
                            border: '1px solid rgba(211, 239, 250, 0.12)',
                            display: 'flex',
                            alignItems: 'center',
                            justifyContent: 'center'
                          }}
                        >
                          <img src={thumb} alt={item.name} style={{ width: '100%', height: '100%', objectFit: 'contain', padding: '2px' }} />
                        </div>
                        <div style={{ fontSize: '11px', fontWeight: 600, color: '#D3EFFA', whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                          {item.name}
                        </div>
                        <div className="font-mono tabular-nums" style={{ fontSize: '9px', color: 'rgba(211, 239, 250, 0.70)' }}>
                          {item.defaultWidth}×{item.defaultDepth}m • {item.defaultFloors} Lt
                        </div>
                      </motion.div>
                    );
                  })}
                </div>
              </motion.div>
            )}

        {/* 2C. 'road' Mode: Integrated Road Profiles & Draw Mode */}
        {activeTool === 'road' && (
          <motion.div
            key="subtoolbar-road"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={SPRING_SHEET}
            style={{
              transformOrigin: 'bottom center',
              display: 'flex',
              alignItems: 'center',
              gap: '8px',
              padding: '8px 14px',
              borderRadius: '20px',
              maxWidth: '100%',
              zIndex: 'var(--z-hud)' as any
            }}
            className="arscity-hud-panel"
          >
            {/* Straight vs Bezier with layoutId spring indicator */}
            <div style={{ position: 'relative', display: 'flex', alignItems: 'center', background: 'var(--fill-control)', borderRadius: '9999px', padding: '2px', border: '1px solid var(--border)' }}>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onPointerDown={() => proceduralAudio.playTaptic('selection')}
                onClick={() => handleRoadDrawModeSelect('straight')}
                style={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  border: 'none',
                  background: 'transparent',
                  color: roadDrawMode === 'straight' ? 'var(--on-accent)' : 'var(--label)',
                  fontSize: '11px',
                  fontWeight: roadDrawMode === 'straight' ? 700 : 500,
                  cursor: 'pointer',
                  zIndex: 1
                }}
              >
                {roadDrawMode === 'straight' && (
                  <motion.div
                    layoutId="activeRoadDrawModePill"
                    transition={SPRING_TACTILE}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: '9999px',
                      background: 'var(--accent)',
                      border: '1.5px solid #072D59',
                      boxShadow: '0 3px 10px rgba(3, 10, 24, 0.28)',
                      zIndex: -1
                    }}
                  />
                )}
                <Minus size={13} />
                <span>Lurus</span>
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onPointerDown={() => proceduralAudio.playTaptic('selection')}
                onClick={() => handleRoadDrawModeSelect('bezier')}
                style={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  border: 'none',
                  background: 'transparent',
                  color: roadDrawMode === 'bezier' ? 'var(--on-accent)' : 'var(--label)',
                  fontSize: '11px',
                  fontWeight: roadDrawMode === 'bezier' ? 800 : 500,
                  cursor: 'pointer',
                  zIndex: 1
                }}
              >
                {roadDrawMode === 'bezier' && (
                  <motion.div
                    layoutId="activeRoadDrawModePill"
                    transition={SPRING_TACTILE}
                    style={{
                      position: 'absolute',
                      inset: 0,
                      borderRadius: '9999px',
                      background: 'var(--accent)',
                      border: '1.5px solid #072D59',
                      boxShadow: '0 3px 10px rgba(3, 10, 24, 0.28)',
                      zIndex: -1
                    }}
                  />
                )}
                <Spline size={13} />
                <span>Lengkung</span>
              </motion.button>
            </div>

            <div style={{ width: '1px', height: '20px', background: 'var(--hairline)' }} />

            {/* Road Profiles */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', overflowX: 'auto' }}>
              {(Object.keys(ROAD_PROFILES) as RoadType[]).map((rt) => {
                const prof = ROAD_PROFILES[rt];
                const isSel = roadType === rt && !isPlacingBrtHalte && !isRoundaboutMode && !isRailMode;

                return (
                  <motion.button
                    key={rt}
                    whileTap={{ scale: 0.95 }}
                    onPointerDown={() => proceduralAudio.playTaptic('selection')}
                    onClick={() => {
                      if (isPlacingBrtHalte) setIsPlacingBrtHalte(false);
                      if (isRoundaboutMode) setIsRoundaboutMode(false);
                      if (isRailMode) setIsRailMode(false);
                      handleRoadTypeSelect(rt);
                    }}
                    style={{
                      padding: '4px 10px',
                      borderRadius: '9999px',
                      border: isSel ? '1.5px solid #072D59' : '1px solid var(--border)',
                      background: isSel ? 'var(--accent)' : 'var(--surface-raised)',
                      color: isSel ? 'var(--on-accent)' : 'var(--label)',
                      boxShadow: isSel ? '0 3px 10px rgba(3, 10, 24, 0.28)' : 'none',
                      fontSize: '11px',
                      fontWeight: isSel ? 800 : 500,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    {prof.name.split(' (')[0]}
                  </motion.button>
                );
              })}
            </div>

            <div style={{ width: '1px', height: '20px', background: 'var(--hairline)' }} />

            {/* Multi-Level Road Elevation (0m Tanah / +6,5m Layang Lv.1 / +12,5m Layang Lv.2 — PgUp/PgDn) & 1-Click Roundabout */}
            {(() => {
              const levels = ROAD_ELEVATION_LEVELS as readonly number[];
              const currentIdx = Math.max(0, levels.indexOf(roadElevationOffset));
              const canStepDown = currentIdx > 0;
              const canStepUp = currentIdx < levels.length - 1;
              const isElevated = roadElevationOffset >= 3.25;
              const elevValueLabel =
                roadElevationOffset >= 9.5
                  ? '+12,5m'
                  : roadElevationOffset >= 3.25
                    ? '+6,5m'
                    : '0m';
              const elevTierLabel =
                roadElevationOffset >= 9.5
                  ? 'Layang Lv.2'
                  : roadElevationOffset >= 3.25
                    ? 'Layang Lv.1'
                    : 'Tanah';

              const stepElevation = (delta: 1 | -1) => {
                if (isPlacingBrtHalte) setIsPlacingBrtHalte(false);
                if (isRoundaboutMode) setIsRoundaboutMode(false);
                if (isRailMode) setIsRailMode(false);
                if (engine?.roadTool && typeof engine.roadTool.stepElevation === 'function') {
                  const next = engine.roadTool.stepElevation(delta);
                  setRoadElevationOffset(next);
                  return;
                }
                const nextIdx = Math.max(0, Math.min(levels.length - 1, currentIdx + delta));
                setRoadElevationOffset(levels[nextIdx]);
              };

              const cycleElevation = () => {
                if (isPlacingBrtHalte) setIsPlacingBrtHalte(false);
                if (isRoundaboutMode) setIsRoundaboutMode(false);
                if (isRailMode) setIsRailMode(false);
                const nextIdx = (currentIdx + 1) % levels.length;
                const nextVal = levels[nextIdx];
                if (engine?.roadTool && typeof engine.roadTool.setElevationOffset === 'function') {
                  engine.roadTool.setElevationOffset(nextVal as any);
                }
                setRoadElevationOffset(nextVal);
              };

              return (
                <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                  <motion.button
                    type="button"
                    data-testid="road-elev-down"
                    whileTap={canStepDown ? { scale: 0.92 } : undefined}
                    disabled={!canStepDown}
                    onPointerDown={() => {
                      if (canStepDown) proceduralAudio.playTaptic('selection');
                    }}
                    onClick={() => stepElevation(-1)}
                    aria-label="Turunkan Elevasi Jalan (PageDown)"
                    title="Turunkan Elevasi Jalan (PageDown)"
                    className="arscity-hud-btn"
                    style={{
                      width: '24px',
                      height: '24px',
                      padding: 0,
                      borderRadius: '9999px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: canStepDown ? 1 : 0.38,
                      cursor: canStepDown ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <Minus size={12} strokeWidth={2.4} />
                  </motion.button>

                  <motion.button
                    type="button"
                    data-testid="road-elev-badge"
                    whileTap={{ scale: 0.96 }}
                    onPointerDown={() => proceduralAudio.playTaptic('selection')}
                    onClick={cycleElevation}
                    title="Level Elevasi Jalan: Tanah (0m) / Layang Lv.1 (+6,5m) / Layang Lv.2 (+12,5m) — [PageUp]/[PageDown]"
                    style={{
                      display: 'inline-flex',
                      alignItems: 'center',
                      gap: '5px',
                      padding: '4px 10px',
                      borderRadius: '9999px',
                      border: isElevated ? '1.5px solid #072D59' : '1px solid var(--border)',
                      background: isElevated ? 'var(--accent)' : 'var(--surface-raised)',
                      color: isElevated ? 'var(--on-accent)' : 'var(--label)',
                      fontSize: '10.5px',
                      fontWeight: isElevated ? 800 : 600,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    <Layers size={12} />
                    <span className="font-mono tabular-nums" style={{ fontWeight: 800 }}>
                      {elevValueLabel}
                    </span>
                    <span style={{ opacity: isElevated ? 0.92 : 0.8 }}>{elevTierLabel}</span>
                  </motion.button>

                  <motion.button
                    type="button"
                    data-testid="road-elev-up"
                    whileTap={canStepUp ? { scale: 0.92 } : undefined}
                    disabled={!canStepUp}
                    onPointerDown={() => {
                      if (canStepUp) proceduralAudio.playTaptic('selection');
                    }}
                    onClick={() => stepElevation(1)}
                    aria-label="Naikkan Elevasi Jalan (PageUp)"
                    title="Naikkan Elevasi Jalan (PageUp)"
                    className="arscity-hud-btn"
                    style={{
                      width: '24px',
                      height: '24px',
                      padding: 0,
                      borderRadius: '9999px',
                      display: 'inline-flex',
                      alignItems: 'center',
                      justifyContent: 'center',
                      opacity: canStepUp ? 1 : 0.38,
                      cursor: canStepUp ? 'pointer' : 'not-allowed',
                    }}
                  >
                    <Plus size={12} strokeWidth={2.4} />
                  </motion.button>
                </div>
              );
            })()}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onPointerDown={() => proceduralAudio.playTaptic('selection')}
                onClick={() => {
                  const selNode = engine?.roadManager?.getSelectedNode?.();
                  if (selNode && engine?.roadManager?.canConvertToRoundabout?.(selNode.id)) {
                    engine.convertIntersectionToRoundabout(selNode.id);
                    return;
                  }
                  setIsRoundaboutMode(!isRoundaboutMode);
                }}
                title="Klik persimpangan 3/4 arah untuk mengubah menjadi Bundaran berlandskap bebas APILL"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 9px',
                  borderRadius: '9999px',
                  border: isRoundaboutMode ? '1.5px solid #072D59' : '1px solid var(--border)',
                  background: isRoundaboutMode ? 'var(--accent)' : 'var(--surface-raised)',
                  color: isRoundaboutMode ? 'var(--on-accent)' : 'var(--label)',
                  fontSize: '10.5px',
                  fontWeight: isRoundaboutMode ? 800 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                <RefreshCw size={12} />
                <span>Ubah ke Bundaran</span>
              </motion.button>
            </div>

            <div style={{ width: '1px', height: '20px', background: 'var(--hairline)' }} />

            {/* BRT Trans-Nusantara Active Transit & Manual Halte Stop Placement */}
            <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onPointerDown={() => proceduralAudio.playTaptic('selection')}
                onClick={() => setBrtTransitEnabled(!brtTransitEnabled)}
                title="Aktifkan koridor & armada Bus BRT Trans-Nusantara (-25% mobil pribadi radius 250m)"
                className={`arscity-hud-btn${brtTransitEnabled ? ' active' : ''}`}
                style={{
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  fontSize: '11px',
                  whiteSpace: 'nowrap'
                }}
              >
                <Bus size={13} />
                <span>BRT</span>
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onPointerDown={() => proceduralAudio.playTaptic('selection')}
                onClick={() => setIsPlacingBrtHalte(!isPlacingBrtHalte)}
                title="Klik jalan untuk memasang Halte BRT Trans-Nusantara manual"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  border: isPlacingBrtHalte ? '1.5px solid #072D59' : '1px solid var(--border)',
                  background: isPlacingBrtHalte ? 'var(--accent)' : 'var(--surface-raised)',
                  color: isPlacingBrtHalte ? 'var(--on-accent)' : 'var(--label)',
                  fontSize: '11px',
                  fontWeight: isPlacingBrtHalte ? 800 : 500,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                <MapPin size={13} />
                <span>+ Halte BRT</span>
              </motion.button>
              <motion.button
                whileTap={{ scale: 0.95 }}
                onPointerDown={() => proceduralAudio.playTaptic('selection')}
                onClick={() => setIsRailMode(!isRailMode)}
                title="Mode Rel Perkotaan: KRL Permukaan 0m & LRT Layang +7m (PageUp/PageDown)"
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '4px',
                  padding: '4px 10px',
                  borderRadius: '9999px',
                  border: isRailMode ? '1.5px solid #072D59' : '1px solid var(--border)',
                  background: isRailMode ? 'var(--accent)' : 'var(--surface-raised)',
                  color: isRailMode ? 'var(--on-accent)' : 'var(--label)',
                  fontSize: '11px',
                  fontWeight: isRailMode ? 800 : 600,
                  cursor: 'pointer',
                  whiteSpace: 'nowrap'
                }}
              >
                <TrainFront size={13} />
                <span>Rel KRL/LRT</span>
              </motion.button>
              {isRailMode && (
                <>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    onClick={() => {
                      setRailSubMode('track');
                      setRailElevationMode('krl_surface');
                    }}
                    title="Rel KRL Permukaan 0m dengan palang perlintasan otomatis (PageDown)"
                    className={`arscity-hud-btn font-mono tabular-nums${railSubMode === 'track' && railElevationMode === 'krl_surface' ? ' active' : ''}`}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '9999px',
                      fontSize: '10.5px',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    KRL 0m
                  </motion.button>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    onClick={() => {
                      setRailSubMode('track');
                      setRailElevationMode('lrt_elevated');
                    }}
                    title="Rel LRT Layang +7m dengan viaduk beton & pilar (PageUp)"
                    className={`arscity-hud-btn font-mono tabular-nums${railSubMode === 'track' && railElevationMode === 'lrt_elevated' ? ' active' : ''}`}
                    style={{
                      padding: '4px 8px',
                      borderRadius: '9999px',
                      fontSize: '10.5px',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    LRT +7m
                  </motion.button>
                  <motion.button
                    whileTap={{ scale: 0.95 }}
                    onClick={() => setRailSubMode(railSubMode === 'station' ? 'track' : 'station')}
                    title="Pasang Stasiun LRT/KRL Nusantara beratap lengkung pada rel"
                    style={{
                      padding: '4px 9px',
                      borderRadius: '9999px',
                      border: railSubMode === 'station' ? '1.5px solid #072D59' : '1px solid var(--border)',
                      background: railSubMode === 'station' ? 'var(--accent)' : 'var(--surface-raised)',
                      color: railSubMode === 'station' ? 'var(--on-accent)' : 'var(--label)',
                      fontSize: '10.5px',
                      fontWeight: 700,
                      cursor: 'pointer',
                      whiteSpace: 'nowrap'
                    }}
                  >
                    + Stasiun
                  </motion.button>
                </>
              )}
              {(railTrainCount > 0 || (engine?.railTransitSystem?.trains?.length ?? 0) > 0) && (
                <motion.button
                  whileTap={{ scale: 0.95 }}
                  onClick={() => {
                    if (followingTrainId) {
                      setFollowingTrainId(null);
                    } else {
                      engine?.boardOrFollowTrain();
                    }
                  }}
                  title="Naik / Ikuti Kereta KRL/LRT Nusantara (Esc untuk keluar)"
                  className={`arscity-hud-btn${followingTrainId ? ' active' : ''}`}
                  style={{
                    padding: '4px 9px',
                    borderRadius: '9999px',
                    fontSize: '10.5px',
                    whiteSpace: 'nowrap'
                  }}
                >
                  <TrainFront size={12} />
                  <span>{followingTrainId ? 'Lepas Kereta (Esc)' : 'Naik / Ikuti Kereta'}</span>
                </motion.button>
              )}
            </div>

            <button
              onClick={() => {
                if (isPlacingBrtHalte) setIsPlacingBrtHalte(false);
                if (isRoundaboutMode) setIsRoundaboutMode(false);
                if (isRailMode) setIsRailMode(false);
                setActiveTool('select');
              }}
              onPointerDown={() => proceduralAudio.playTaptic('light')}
              style={{ width: '22px', height: '22px', borderRadius: '50%', background: 'var(--fill-control)', border: 'none', color: 'var(--label-secondary)', display: 'flex', alignItems: 'center', justifyContent: 'center', cursor: 'pointer' }}
            >
              <X size={12} />
            </button>
          </motion.div>
        )}

        {/* 2D. 'zone' Mode: Compact 2-Row Dept. of Planning District Planner (Collapsible) */}
        {activeTool === 'zone' && (
          <motion.div
            key="subtoolbar-zone"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={SPRING_SHEET}
            style={{
              transformOrigin: 'bottom center',
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'stretch',
              gap: '5px',
              padding: '6px 10px',
              borderRadius: '16px',
              width: 'max-content',
              maxWidth: 'min(960px, calc(100vw - 260px))',
              boxSizing: 'border-box',
              zIndex: 'var(--z-hud)' as any,
              pointerEvents: isCanvasDragging ? 'none' : 'auto'
            }}
            className="arscity-hud-panel"
          >
            {/* Row 1 (Single Dense Primary Row): Zone Type Pills + Bangun Otomatis + Collapse + Close */}
            <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: '6px' }}>
              <div style={{ display: 'flex', alignItems: 'center', flexWrap: 'nowrap', overflowX: 'auto', gap: '4px', flex: 1, scrollbarWidth: 'none' }}>
                {(Object.keys(ZONE_RULES) as ZoneType[]).map((zt) => {
                  const rule = ZONE_RULES[zt];
                  const isSel = activeZone === zt;

                  return (
                    <motion.button
                      key={zt}
                      whileTap={{ scale: 0.95 }}
                      onPointerDown={() => proceduralAudio.playTaptic('selection')}
                      onClick={() => handleZoneSelect(zt)}
                      style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: '5px',
                        padding: '3px 8px',
                        borderRadius: '9999px',
                        border: isSel ? '1.5px solid #072D59' : '1px solid var(--border)',
                        background: isSel ? 'var(--accent)' : 'var(--surface-raised)',
                        color: isSel ? 'var(--on-accent)' : 'var(--label)',
                        boxShadow: isSel ? '0 2px 8px rgba(3, 10, 24, 0.24)' : 'none',
                        fontSize: '10.5px',
                        fontWeight: isSel ? 800 : 500,
                        cursor: 'pointer',
                        whiteSpace: 'nowrap',
                        flexShrink: 0
                      }}
                    >
                      <span style={{ width: '7px', height: '7px', borderRadius: '50%', background: rule.color, border: isSel ? '1px solid var(--on-accent)' : 'none' }} />
                      <span>{rule.name.split(' (')[0]}</span>
                    </motion.button>
                  );
                })}
              </div>

              <div style={{ display: 'flex', alignItems: 'center', gap: '4px', flexShrink: 0 }}>
                <motion.button
                  whileTap={{ scale: 0.95 }}
                  onPointerDown={() => proceduralAudio.playTaptic('medium')}
                  onClick={() => {
                    if (!engine) return;
                    const cmd = AutoZoningService.createAutoDevelopAllLotsCommand(engine);
                    if (cmd) engine.executeCommand(cmd);
                  }}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '4px',
                    padding: '4px 10px',
                    borderRadius: '9999px',
                    background: 'var(--good-subtle)',
                    border: '1px solid var(--good-border)',
                    color: 'var(--good-ink)',
                    fontSize: '10.5px',
                    fontWeight: 700,
                    whiteSpace: 'nowrap',
                    cursor: 'pointer'
                  }}
                  title="Bangun Seluruh Kavling Kosong Secara Otomatis"
                >
                  <Sparkles size={11} />
                  <span>Bangun Otomatis</span>
                </motion.button>

                <button
                  onClick={() => setIsZoneParamsCollapsed((prev) => !prev)}
                  onPointerDown={() => proceduralAudio.playTaptic('light')}
                  aria-label={isZoneParamsCollapsed ? 'Buka Parameter Zona' : 'Lipat Parameter Zona'}
                  title={isZoneParamsCollapsed ? 'Buka Parameter Blok & Kavling' : 'Lipat Parameter Blok & Kavling'}
                  style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: '3px',
                    height: '22px',
                    padding: '0 7px',
                    borderRadius: '9999px',
                    background: 'var(--fill-control)',
                    border: '1px solid var(--border)',
                    color: 'var(--label)',
                    fontSize: '10px',
                    fontWeight: 700,
                    cursor: 'pointer',
                    whiteSpace: 'nowrap'
                  }}
                >
                  {isZoneParamsCollapsed ? <ChevronUp size={11} /> : <ChevronDown size={11} />}
                  <span>{isZoneParamsCollapsed ? 'Parameter' : 'Lipat'}</span>
                </button>

                <button
                  onClick={() => setActiveTool('select')}
                  onPointerDown={() => proceduralAudio.playTaptic('light')}
                  aria-label="Tutup Zona"
                  style={{
                    width: '22px',
                    height: '22px',
                    borderRadius: '50%',
                    background: 'var(--fill-control)',
                    border: '1px solid var(--border)',
                    color: 'var(--label-secondary)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'center',
                    cursor: 'pointer',
                    flexShrink: 0
                  }}
                >
                  <X size={11} />
                </button>
              </div>
            </div>

            {/* Row 2 (Collapsible Dense Single Parameter Strip): Pola Blok, Kavling, Blok, Parkir, Gambar, & Lot Cepat */}
            {!isZoneParamsCollapsed && (
              <div
                style={{
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'flex-start',
                  flexWrap: 'nowrap',
                  overflowX: 'auto',
                  scrollbarWidth: 'none',
                  gap: '5px',
                  paddingTop: '2px'
                }}
              >
                {/* Pola Jalan Blok */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '3px', background: 'var(--fill-control)', padding: '2px 5px', borderRadius: '9999px', border: '1px solid var(--border)', flexShrink: 0 }}>
                  <span style={{ fontSize: '9.5px', color: 'var(--label-secondary)', fontWeight: 700, paddingRight: '2px' }}>Pola:</span>
                  {([
                    { id: 'grid' as DistrictTopology, label: 'Grid' },
                    { id: 'curvy' as DistrictTopology, label: 'Curvy' },
                    { id: 'cul_de_sac' as DistrictTopology, label: 'Cul-de-sac' },
                    { id: 'superblock' as DistrictTopology, label: 'Superblok' },
                  ]).map((topo) => {
                    const isSel = districtTopology === topo.id;
                    return (
                      <button
                        key={topo.id}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        onClick={() => setDistrictTopology(topo.id)}
                        style={{
                          padding: '2px 6px',
                          borderRadius: '9999px',
                          border: isSel ? '1.5px solid #072D59' : '1px solid transparent',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                        title={`Pola Jalan ${topo.label}`}
                      >
                        {topo.label}
                      </button>
                    );
                  })}
                </div>

                {/* Kepadatan Kavling (Lots) */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', background: 'var(--fill-control)', padding: '2px 5px', borderRadius: '9999px', border: '1px solid var(--border)', flexShrink: 0 }}>
                  <span style={{ fontSize: '9.5px', color: 'var(--label-secondary)', fontWeight: 700 }}>Kavling:</span>
                  {([
                    { id: 'compact' as LotDensityMode, label: 'Padat 8m' },
                    { id: 'roomy' as LotDensityMode, label: 'Lega 13m' },
                    { id: 'spacious' as LotDensityMode, label: 'Luas 19m' },
                  ]).map((d) => {
                    const isSel = lotDensity === d.id;
                    return (
                      <button
                        key={d.id}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        onClick={() => setLotDensity(d.id)}
                        style={{
                          padding: '2px 6px',
                          borderRadius: '9999px',
                          border: isSel ? '1.5px solid #072D59' : '1px solid transparent',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {d.label}
                      </button>
                    );
                  })}
                </div>

                {/* Kebijakan Parkir */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', background: 'var(--fill-control)', padding: '2px 5px', borderRadius: '9999px', border: '1px solid var(--border)', flexShrink: 0 }}>
                  <span style={{ fontSize: '9.5px', color: 'var(--label-secondary)', fontWeight: 700 }}>Parkir:</span>
                  {([
                    { id: 'none' as ParkingPolicyMode, label: 'Tanpa' },
                    { id: 'standard' as ParkingPolicyMode, label: 'Std' },
                    { id: 'generous' as ParkingPolicyMode, label: 'Lega' },
                  ]).map((pk) => {
                    const isSel = parkingPolicy === pk.id;
                    return (
                      <button
                        key={pk.id}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        onClick={() => setParkingPolicy(pk.id)}
                        style={{
                          padding: '2px 6px',
                          borderRadius: '9999px',
                          border: isSel ? '1.5px solid #072D59' : '1px solid transparent',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {pk.label}
                      </button>
                    );
                  })}
                </div>

                {/* Mode Gambar */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', background: 'var(--fill-control)', padding: '2px 5px', borderRadius: '9999px', border: '1px solid var(--border)', flexShrink: 0 }}>
                  <span style={{ fontSize: '9.5px', color: 'var(--label-secondary)', fontWeight: 700 }}>Gambar:</span>
                  {([
                    { id: 'rectangle' as ZoneDrawMode, label: 'Kotak' },
                    { id: 'corners' as ZoneDrawMode, label: 'Sudut' },
                    { id: 'freehand' as ZoneDrawMode, label: 'Kurva' },
                  ]).map((dm) => {
                    const isSel = zoneDrawingMode === dm.id;
                    return (
                      <button
                        key={dm.id}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        onClick={() => setZoneDrawingMode(dm.id)}
                        style={{
                          padding: '2px 6px',
                          borderRadius: '9999px',
                          border: isSel ? '1.5px solid #072D59' : '1px solid transparent',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {dm.label}
                      </button>
                    );
                  })}
                </div>

                {/* Ukuran Blok */}
                <div style={{ display: 'flex', alignItems: 'center', gap: '2px', background: 'var(--fill-control)', padding: '2px 5px', borderRadius: '9999px', border: '1px solid var(--border)', flexShrink: 0 }}>
                  <span style={{ fontSize: '9.5px', color: 'var(--label-secondary)', fontWeight: 700 }}>Blok:</span>
                  {([
                    { id: 'small' as BlockSizeMode, label: '36m' },
                    { id: 'auto' as BlockSizeMode, label: '50m' },
                    { id: 'large' as BlockSizeMode, label: '72m' },
                  ]).map((bs) => {
                    const isSel = blockSize === bs.id;
                    return (
                      <button
                        key={bs.id}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        onClick={() => setBlockSize(bs.id)}
                        style={{
                          padding: '2px 6px',
                          borderRadius: '9999px',
                          border: isSel ? '1.5px solid #072D59' : '1px solid transparent',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        {bs.label}
                      </button>
                    );
                  })}
                </div>

                {/* Quick Lot Presets */}
                <div style={{ display: 'flex', alignItems: 'center', background: 'var(--fill-control)', borderRadius: '9999px', padding: '2px', border: '1px solid var(--border)', flexShrink: 0 }}>
                  {[
                    { w: 12, l: 15, label: '12×15m' },
                    { w: 15, l: 20, label: '15×20m' },
                    { w: 20, l: 30, label: '20×30m' }
                  ].map((sz) => {
                    const isSel = activeLotSize === sz.label;
                    return (
                      <button
                        key={sz.label}
                        onPointerDown={() => proceduralAudio.playTaptic('selection')}
                        onClick={() => handleLotSizeChange(sz.w, sz.l, sz.label)}
                        style={{
                          padding: '2px 6px',
                          borderRadius: '9999px',
                          border: isSel ? '1.5px solid #072D59' : '1px solid transparent',
                          background: isSel ? 'var(--accent)' : 'transparent',
                          color: isSel ? 'var(--on-accent)' : 'var(--label)',
                          fontSize: '10px',
                          fontWeight: isSel ? 700 : 500,
                          cursor: 'pointer',
                          whiteSpace: 'nowrap',
                        }}
                      >
                        <span className="font-mono tabular-nums">{sz.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </motion.div>
        )}

        {/* 2E. 'nature' Mode: Tabbed 24-Item Aesthetic Landscape Palette */}
        {activeTool === 'nature' && (
          <motion.div
            key="subtoolbar-nature"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={SPRING_SHEET}
            style={{ transformOrigin: 'bottom center', width: '100%' }}
          >
            <LandscapeSubToolbar />
          </motion.div>
        )}

        {/* 2F. 'terraform' Mode: River & Terrain Sculptor Subtoolbar */}
        {activeTool === 'terraform' && (
          <TerraformSubToolbar key="subtoolbar-terraform" />
        )}

        {/* 2G. 'demolish' Mode: SimCity Bulldozer Banner */}
        {activeTool === 'demolish' && (
          <motion.div
            key="subtoolbar-demolish"
            className="arscity-hud-panel"
            initial={{ opacity: 0, scale: 0.94, y: 16 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.94, y: 16 }}
            transition={SPRING_SHEET}
            style={{
              display: 'flex',
              alignItems: 'center',
              gap: '10px',
              padding: '8px 16px',
              borderRadius: '9999px',
              border: '1.5px solid var(--bad-border)',
              boxShadow: '0 6px 20px rgba(7, 45, 89, 0.18)',
              color: 'var(--bad-ink)',
              fontSize: '12px',
              fontWeight: 600,
            }}
          >
            <Trash2 size={15} style={{ color: 'var(--bad-ink)', flexShrink: 0 }} />
            <span>Mode Buldoser: Klik gedung, jalan, pohon, atau alur sungai untuk menghancurkan</span>
            <button
              onClick={() => setActiveTool('select')}
              style={{
                marginLeft: '6px',
                padding: '3px 10px',
                borderRadius: '8px',
                background: 'var(--bad-surface)',
                border: '1px solid var(--bad-border)',
                color: 'var(--bad-ink)',
                cursor: 'pointer',
                fontSize: '11px',
                fontWeight: 700,
              }}
            >
              Selesai
            </button>
          </motion.div>
        )}
          </AnimatePresence>
        </div>
      </div>
    </div>
  );
});
