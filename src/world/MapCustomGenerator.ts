import {
  CitySaveData,
  SerializedBuilding,
  SerializedLot,
  SerializedRoadEdge,
  SerializedRoadNode,
} from '../io/CitySerializer';
import { createMalioboroMapData } from './MalioboroPreset';
import { createModernGridMapData } from './ModernGridPreset';
import type { Terrain, GeographicPresetMode } from './Terrain';
import type { RoadManager } from '../roads/RoadManager';
import type { LandscapeManager } from './LandscapeManager';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';

export type MapSizeMeters = 400 | 800 | 1200 | 1600 | 2000;
export type GameMode = 'sandbox' | 'simulation';

export const TERRAIN_CHUNK_SIZE_METERS = 200;
export const MAX_MAP_SIZE_METERS = 2000;

export interface MapSizePreset {
  size: MapSizeMeters;
  label: string;
  shortLabel: string;
  areaHa: number;
  chunksPerSide: number;
  chunkCount: number;
  recommendedSegments: number;
  performanceLabel: string;
}

export const MAP_SIZE_PRESETS: readonly MapSizePreset[] = [
  {
    size: 400,
    label: 'Kompak — 400×400m',
    shortLabel: 'Kompak',
    areaHa: 16,
    chunksPerSide: 2,
    chunkCount: 4,
    recommendedSegments: 128,
    performanceLabel: 'Ultra Ringan (144 FPS)',
  },
  {
    size: 800,
    label: 'Menengah — 800×800m',
    shortLabel: 'Menengah',
    areaHa: 64,
    chunksPerSide: 4,
    chunkCount: 16,
    recommendedSegments: 192,
    performanceLabel: 'Seimbang (90-120 FPS)',
  },
  {
    size: 1200,
    label: 'Besar — 1.200×1.200m',
    shortLabel: 'Besar',
    areaHa: 144,
    chunksPerSide: 6,
    chunkCount: 36,
    recommendedSegments: 240,
    performanceLabel: 'Distrik Luas (60-90 FPS)',
  },
  {
    size: 1600,
    label: 'Luas — 1.600×1.600m',
    shortLabel: 'Luas',
    areaHa: 256,
    chunksPerSide: 8,
    chunkCount: 64,
    recommendedSegments: 256,
    performanceLabel: 'Skala Kota (60 FPS)',
  },
  {
    size: 2000,
    label: 'Metropolitan — 2.000×2.000m',
    shortLabel: 'Metropolitan',
    areaHa: 400,
    chunksPerSide: 10,
    chunkCount: 100,
    recommendedSegments: 300,
    performanceLabel: 'Skala Metropolitan (GPU Menengah+)',
  },
];

export function getMapSizePreset(size: number): MapSizePreset {
  let closest = MAP_SIZE_PRESETS[0];
  let bestDiff = Math.abs(size - closest.size);
  for (const preset of MAP_SIZE_PRESETS) {
    const diff = Math.abs(size - preset.size);
    if (diff < bestDiff) {
      bestDiff = diff;
      closest = preset;
    }
  }
  return closest;
}

export type RoadLayoutPattern =
  | 'blank_canvas'
  | 'malioboro_corridor'
  | 'modern_grid'
  | 'radial_boulevard'
  | 'waterfront_coastal';

export type RiverPatternMode =
  | 'none'
  | 'straight_center'
  | 'meander'
  | 'confluence';

export type TerrainContourMode =
  | 'flat_plain'
  | 'river_valley'
  | 'hills';

export type DominantArchitectureStyle =
  | 'nusantara_tropis'
  | 'modern_kaca'
  | 'kampung_komunal'
  | 'mix_eklektik';

export interface CustomMapConfig {
  cityName: string;
  mapSize?: MapSizeMeters | number;
  geographicPreset?: GeographicPresetMode;
  gameMode?: GameMode;
  layoutTemplate: RoadLayoutPattern;
  topography: TerrainContourMode | 'tropical_river_valley' | 'natural_hills';
  riverMode?: RiverPatternMode;
  riverWidth?: number; // 8m - 36m
  riverAngleDeg?: number; // -90 - +90 deg
  hillHeight?: number; // 4m - 24m
  treeDensityPercent?: number; // 0 - 100
  treeDensity?: 'none' | 'medium' | 'lush';
  architecturalStyle?: DominantArchitectureStyle;
  startTime: number;
}

export interface RiverCurve2D {
  points: Array<[number, number]>; // [x, z] Bezier/polyline control points
  isTributary?: boolean;
}

function rotatePointXZ(x: number, z: number, angleRad: number): [number, number] {
  const cos = Math.cos(angleRad);
  const sin = Math.sin(angleRad);
  return [x * cos - z * sin, x * sin + z * cos];
}

export function normalizeTopographyMode(
  topo: CustomMapConfig['topography']
): TerrainContourMode {
  if (topo === 'tropical_river_valley' || topo === 'river_valley') return 'river_valley';
  if (topo === 'natural_hills' || topo === 'hills') return 'hills';
  return 'flat_plain';
}

export function resolveRiverMode(config: CustomMapConfig): RiverPatternMode {
  if (config.riverMode) return config.riverMode;
  if (config.topography === 'tropical_river_valley') return 'meander';
  // Coastal, island, and archipelago presets already provide a natural ocean/bay waterfront;
  // never carve an unsolicited straight/meandering river straight across the beach & open ocean.
  if (
    config.geographicPreset === 'coastal_beach' ||
    config.geographicPreset === 'island' ||
    config.geographicPreset === 'archipelago'
  ) {
    return 'none';
  }
  if (config.layoutTemplate === 'waterfront_coastal') return 'meander';
  return 'none';
}

export function resolveTreeDensityPercent(config: CustomMapConfig): number {
  if (typeof config.treeDensityPercent === 'number') {
    return Math.max(0, Math.min(100, config.treeDensityPercent));
  }
  if (config.treeDensity === 'none') return 0;
  if (config.treeDensity === 'lush') return 85;
  return 45;
}

/**
 * Generates rotated XZ Bezier control points for rivers in [-span, +span] world space.
 */
export function computeRiverCurves(
  mode: RiverPatternMode,
  angleDeg: number = 20,
  span: number = 175
): RiverCurve2D[] {
  if (mode === 'none') return [];
  const rad = (angleDeg * Math.PI) / 180;

  if (mode === 'straight_center') {
    return [
      {
        points: [
          rotatePointXZ(-span, 0, rad),
          rotatePointXZ(-span * 0.33, 0, rad),
          rotatePointXZ(span * 0.33, 0, rad),
          rotatePointXZ(span, 0, rad),
        ],
      },
    ];
  }

  if (mode === 'meander') {
    return [
      {
        points: [
          rotatePointXZ(-span, -36, rad),
          rotatePointXZ(-span * 0.38, 48, rad),
          rotatePointXZ(span * 0.36, -46, rad),
          rotatePointXZ(span, 34, rad),
        ],
      },
    ];
  }

  // confluence: main channel + joining tributary from upper flank into (0, 0)
  return [
    {
      points: [
        rotatePointXZ(-span, -14, rad),
        rotatePointXZ(-span * 0.34, 18, rad),
        rotatePointXZ(span * 0.34, -12, rad),
        rotatePointXZ(span, 10, rad),
      ],
    },
    {
      points: [
        rotatePointXZ(-span * 0.35, -span * 0.92, rad),
        rotatePointXZ(-span * 0.2, -span * 0.48, rad),
        rotatePointXZ(-6, -12, rad),
        rotatePointXZ(0, 0, rad),
      ],
      isTributary: true,
    },
  ];
}

export function sampleCubicBezierXZ(
  pts: Array<[number, number]>,
  t: number
): [number, number] {
  if (pts.length === 2) {
    return [
      pts[0][0] + (pts[1][0] - pts[0][0]) * t,
      pts[0][1] + (pts[1][1] - pts[0][1]) * t,
    ];
  }
  const p0 = pts[0];
  const p1 = pts[1] || pts[0];
  const p2 = pts[2] || pts[pts.length - 1];
  const p3 = pts[3] || pts[pts.length - 1];
  const u = 1 - t;
  const uu = u * u;
  const tt = t * t;
  return [
    uu * u * p0[0] + 3 * uu * t * p1[0] + 3 * u * tt * p2[0] + tt * t * p3[0],
    uu * u * p0[1] + 3 * uu * t * p1[1] + 3 * u * tt * p2[1] + tt * t * p3[1],
  ];
}

interface StylePresetSpec {
  primaryPresetKey: string;
  secondaryPresetKey: string;
  landmarkPresetKey: string;
  wallColor: string;
  roofType: 'joglo' | 'hip' | 'gable' | 'flat';
  wallMaterial: 'plaster' | 'wood' | 'brick' | 'concrete' | 'glass_curtain' | 'stone_candi';
  roofMaterial: 'clay_tile' | 'concrete' | 'metal' | 'wooden_shingle';
}

function getStylePresetSpec(style: DominantArchitectureStyle = 'nusantara_tropis'): StylePresetSpec {
  switch (style) {
    case 'modern_kaca':
      return {
        primaryPresetKey: 'office_glass_tower',
        secondaryPresetKey: 'ruko_3fl',
        landmarkPresetKey: 'modern_civic_hall',
        wallColor: '#DBF2FC',
        roofType: 'flat',
        wallMaterial: 'glass_curtain',
        roofMaterial: 'metal',
      };
    case 'kampung_komunal':
      return {
        primaryPresetKey: 'house_54',
        secondaryPresetKey: 'warmindo_modern',
        landmarkPresetKey: 'pendopo_joglo',
        wallColor: '#FEF3C7',
        roofType: 'hip',
        wallMaterial: 'plaster',
        roofMaterial: 'clay_tile',
      };
    case 'mix_eklektik':
      return {
        primaryPresetKey: 'modern_villa',
        secondaryPresetKey: 'ruko_2fl',
        landmarkPresetKey: 'joglo',
        wallColor: '#F1F5F9',
        roofType: 'hip',
        wallMaterial: 'plaster',
        roofMaterial: 'clay_tile',
      };
    case 'nusantara_tropis':
    default:
      return {
        primaryPresetKey: 'house_54',
        secondaryPresetKey: 'modern_villa',
        landmarkPresetKey: 'pendopo_joglo',
        wallColor: '#F8FAFC',
        roofType: 'hip',
        wallMaterial: 'plaster',
        roofMaterial: 'clay_tile',
      };
  }
}

function applyArchitecturalStyleToSaveData(
  data: CitySaveData,
  style?: DominantArchitectureStyle
): CitySaveData {
  if (!style) return data;
  const spec = getStylePresetSpec(style);
  if (style === 'mix_eklektik') return data;

  data.buildings = data.buildings.map((b, idx) => {
    const pk = (b.presetKey || '').toLowerCase();
    const isLandmark =
      b.id.includes('landmark') ||
      b.id.includes('joglo') ||
      b.category === 'public' ||
      pk.includes('joglo') ||
      pk.includes('pendopo') ||
      idx === 0;

    if (isLandmark) {
      return {
        ...b,
        presetKey: spec.landmarkPresetKey,
        wallColor: spec.wallColor,
        roofType: spec.landmarkPresetKey.includes('joglo') ? 'joglo' : spec.roofType,
        roofMaterial: spec.roofMaterial,
      };
    }

    // Preserve multi-story commercial shophouses/towers cleanly instead of turning them into 1-floor pavilions
    const isMultiStoryCommercial =
      b.category === 'commercial' && ((b.floorCount || 1) >= 2 || pk.includes('ruko') || pk.includes('cafe') || pk.includes('resto'));
    const nextPresetKey = isMultiStoryCommercial
      ? b.presetKey
      : (b.floorCount || 1) >= 2 && spec.primaryPresetKey === 'house_54'
        ? spec.secondaryPresetKey
        : idx % 2 === 0
          ? spec.primaryPresetKey
          : spec.secondaryPresetKey;

    const keepsFlatCommercial = isMultiStoryCommercial && (pk.includes('ruko') || pk.includes('cafe') || pk.includes('resto'));
    return {
      ...b,
      presetKey: nextPresetKey,
      wallColor: spec.wallColor,
      wallMaterial: keepsFlatCommercial && spec.wallMaterial === 'wood' ? 'plaster' : spec.wallMaterial,
      roofMaterial: spec.roofMaterial,
      roofType: keepsFlatCommercial ? b.roofType || 'flat' : spec.roofType,
    };
  });
  return data;
}

function buildRadialBoulevardData(config: CustomMapConfig): CitySaveData {
  const nodes: SerializedRoadNode[] = [];
  const edges: SerializedRoadEdge[] = [];
  const buildings: SerializedBuilding[] = [];
  const lots: SerializedLot[] = [];
  const spec = getStylePresetSpec(config.architecturalStyle);

  const ringRadius = 46;
  const outerRadius = 115;
  const ringCount = 8;

  for (let i = 0; i < ringCount; i++) {
    const a = (i / ringCount) * Math.PI * 2;
    nodes.push({
      id: `rad_ring_${i}`,
      x: Math.round(Math.cos(a) * ringRadius * 10) / 10,
      y: 0,
      z: Math.round(Math.sin(a) * ringRadius * 10) / 10,
      connectedEdgeIds: [],
    });
  }

  for (let i = 0; i < ringCount; i++) {
    const next = (i + 1) % ringCount;
    const n1 = nodes[i];
    const n2 = nodes[next];
    const edgeId = `rad_edge_ring_${i}`;
    edges.push({
      id: edgeId,
      startNodeId: n1.id,
      endNodeId: n2.id,
      type: 'arterial',
      controlPoints: [
        [n1.x, 0, n1.z],
        [n2.x, 0, n2.z],
      ],
      length: Math.hypot(n2.x - n1.x, n2.z - n1.z),
      customProfile: { hasTrees: true, hasStreetLights: true },
    });
    n1.connectedEdgeIds.push(edgeId);
    n2.connectedEdgeIds.push(edgeId);
  }

  // 4 cardinal spokes from ring to outer perimeter + 2 inner cross avenues across center plaza
  const spokes = [0, 2, 4, 6];
  spokes.forEach((ringIdx, k) => {
    const a = (ringIdx / ringCount) * Math.PI * 2;
    const outerNode: SerializedRoadNode = {
      id: `rad_outer_${k}`,
      x: Math.round(Math.cos(a) * outerRadius * 10) / 10,
      y: 0,
      z: Math.round(Math.sin(a) * outerRadius * 10) / 10,
      connectedEdgeIds: [],
    };
    nodes.push(outerNode);
    const ringNode = nodes[ringIdx];
    const edgeId = `rad_spoke_out_${k}`;
    edges.push({
      id: edgeId,
      startNodeId: ringNode.id,
      endNodeId: outerNode.id,
      type: 'collector',
      controlPoints: [
        [ringNode.x, 0, ringNode.z],
        [outerNode.x, 0, outerNode.z],
      ],
      length: outerRadius - ringRadius,
      customProfile: { hasTrees: true, hasStreetLights: true },
    });
    ringNode.connectedEdgeIds.push(edgeId);
    outerNode.connectedEdgeIds.push(edgeId);
  });

  // Inner North-South & East-West diameter
  const centerNode: SerializedRoadNode = {
    id: 'rad_center_0',
    x: 0,
    y: 0,
    z: 0,
    connectedEdgeIds: [],
  };
  nodes.push(centerNode);
  spokes.forEach((ringIdx, k) => {
    const ringNode = nodes[ringIdx];
    const edgeId = `rad_spoke_in_${k}`;
    edges.push({
      id: edgeId,
      startNodeId: centerNode.id,
      endNodeId: ringNode.id,
      type: 'local',
      controlPoints: [
        [0, 0, 0],
        [ringNode.x, 0, ringNode.z],
      ],
      length: ringRadius,
      customProfile: { hasTrees: false, hasStreetLights: true },
    });
    centerNode.connectedEdgeIds.push(edgeId);
    ringNode.connectedEdgeIds.push(edgeId);
  });

  // Starter buildings placed cleanly in the radial quadrants
  const quadrantAngles = [Math.PI * 0.25, Math.PI * 0.75, Math.PI * 1.25, Math.PI * 1.75];
  quadrantAngles.forEach((a, idx) => {
    const dist = 70;
    const bx = Math.cos(a) * dist;
    const bz = Math.sin(a) * dist;
    const isModern = config.architecturalStyle === 'modern_kaca';
    buildings.push({
      id: `rad_bld_${idx}`,
      name: idx === 0 ? 'Paviliun Sentral Boulevard' : `Blok Kuadran ${idx + 1}`,
      category: idx % 2 === 0 ? 'commercial' : 'residential',
      presetKey: idx === 0 ? spec.landmarkPresetKey : idx % 2 === 0 ? spec.secondaryPresetKey : spec.primaryPresetKey,
      position: [bx, 0, bz],
      rotationY: -a + Math.PI / 2,
      width: 14,
      length: 12,
      floorCount: isModern ? (idx % 2 === 0 ? 4 : 3) : 2,
      floorHeight: 3.6,
      roofType: spec.roofType,
      roofOverhang: 1.0,
      wallMaterial: spec.wallMaterial,
      wallColor: spec.wallColor,
      roofMaterial: spec.roofMaterial,
    });
  });

  return {
    version: '2.0.0',
    cityTitle: config.cityName || 'Kota Boulevard Radial',
    timestamp: Date.now(),
    environment: {
      timeOfDay: config.startTime ?? 8.5,
      dayOfYear: 172,
      weather: 'clear',
    },
    roads: { nodes, edges },
    buildings,
    customBuildings: [],
    lots,
    landscape: [],
    displaySettings: {},
  };
}

function buildWaterfrontCoastalData(config: CustomMapConfig): CitySaveData {
  const nodes: SerializedRoadNode[] = [];
  const edges: SerializedRoadEdge[] = [];
  const buildings: SerializedBuilding[] = [];
  const spec = getStylePresetSpec(config.architecturalStyle);

  const riverW = Math.max(8, Math.min(36, config.riverWidth ?? 18));
  const rad = ((config.riverAngleDeg ?? 18) * Math.PI) / 180;
  const promenadeOffset = riverW * 0.5 + 18;

  const pSouth = rotatePointXZ(-115, promenadeOffset, rad);
  const pMidS = rotatePointXZ(-38, promenadeOffset, rad);
  const pMid = rotatePointXZ(0, promenadeOffset, rad);
  const pMidN = rotatePointXZ(38, promenadeOffset, rad);
  const pNorth = rotatePointXZ(115, promenadeOffset, rad);

  // Opposite bank cross-river avenue so bridges spawn across river!
  const pOppWest = rotatePointXZ(-38, -promenadeOffset - 16, rad);
  const pOppEast = rotatePointXZ(38, -promenadeOffset - 16, rad);
  const pBackW = rotatePointXZ(-38, promenadeOffset + 45, rad);
  const pBackE = rotatePointXZ(38, promenadeOffset + 45, rad);

  const pts: Array<{ id: string; xy: [number, number] }> = [
    { id: 'wf_n_s', xy: pSouth },
    { id: 'wf_n_ms', xy: pMidS },
    { id: 'wf_n_mid', xy: pMid },
    { id: 'wf_n_mn', xy: pMidN },
    { id: 'wf_n_n', xy: pNorth },
    { id: 'wf_opp_w', xy: pOppWest },
    { id: 'wf_opp_e', xy: pOppEast },
    { id: 'wf_back_w', xy: pBackW },
    { id: 'wf_back_e', xy: pBackE },
  ];

  const nodeMap = new Map<string, SerializedRoadNode>();
  pts.forEach((p) => {
    const n: SerializedRoadNode = {
      id: p.id,
      x: Math.round(p.xy[0] * 10) / 10,
      y: 0,
      z: Math.round(p.xy[1] * 10) / 10,
      connectedEdgeIds: [],
    };
    nodes.push(n);
    nodeMap.set(p.id, n);
  });

  const addSeg = (id: string, a: string, b: string, type: 'arterial' | 'collector' | 'local') => {
    const na = nodeMap.get(a)!;
    const nb = nodeMap.get(b)!;
    edges.push({
      id,
      startNodeId: a,
      endNodeId: b,
      type,
      controlPoints: [
        [na.x, 0, na.z],
        [nb.x, 0, nb.z],
      ],
      length: Math.hypot(nb.x - na.x, nb.z - na.z),
      customProfile: { hasTrees: true, hasStreetLights: true },
    });
    na.connectedEdgeIds.push(id);
    nb.connectedEdgeIds.push(id);
  };

  addSeg('wf_prom_1', 'wf_n_s', 'wf_n_ms', 'arterial');
  addSeg('wf_prom_2', 'wf_n_ms', 'wf_n_mid', 'arterial');
  addSeg('wf_prom_3', 'wf_n_mid', 'wf_n_mn', 'arterial');
  addSeg('wf_prom_4', 'wf_n_mn', 'wf_n_n', 'arterial');
  // Cross-river bridges
  addSeg('wf_bridge_w', 'wf_n_ms', 'wf_opp_w', 'collector');
  addSeg('wf_bridge_e', 'wf_n_mn', 'wf_opp_e', 'collector');
  // Neighborhood inland streets
  addSeg('wf_inland_w', 'wf_n_ms', 'wf_back_w', 'local');
  addSeg('wf_inland_e', 'wf_n_mn', 'wf_back_e', 'local');

  // Waterfront pavilions & shophouses facing the river across the promenade
  [-72, -16, 16, 72].forEach((along, idx) => {
    const bPos = rotatePointXZ(along, promenadeOffset + 15, rad);
    buildings.push({
      id: `wf_bld_${idx}`,
      name: idx === 1 ? 'Paviliun Tepian Sungai' : `Ruko Tepian Air ${idx + 1}`,
      category: idx === 1 ? 'public' : 'commercial',
      presetKey: idx === 1 ? spec.landmarkPresetKey : idx % 2 === 0 ? spec.secondaryPresetKey : spec.primaryPresetKey,
      position: [bPos[0], 0, bPos[1]],
      rotationY: -rad + Math.PI,
      width: 13,
      length: 11,
      floorCount: config.architecturalStyle === 'modern_kaca' ? 3 : 2,
      floorHeight: 3.6,
      roofType: spec.roofType,
      roofOverhang: 1.0,
      wallMaterial: spec.wallMaterial,
      wallColor: spec.wallColor,
      roofMaterial: spec.roofMaterial,
    });
  });

  return {
    version: '2.0.0',
    cityTitle: config.cityName || 'Distrik Pesisir Tepian Air',
    timestamp: Date.now(),
    environment: {
      timeOfDay: config.startTime ?? 8.5,
      dayOfYear: 172,
      weather: 'clear',
    },
    roads: { nodes, edges },
    buildings,
    customBuildings: [],
    lots: [],
    landscape: [],
    displaySettings: {},
  };
}

/**
 * Relocates (and if spanning across the full basin, cleanly prunes) starter layouts
 * onto dry caldera lakeshore/rim terrain outside the central caldera lake basin
 * (`r <= 0.115 * mapSize`, waterLevelY = 4.8m) and away from the southern coastal flank.
 */
export function relocateLayoutForCalderaLake(
  data: CitySaveData,
  mapSize: number
): CitySaveData {
  const safeSize = Math.max(400, mapSize);
  const half = safeSize * 0.5;
  const lakeRadius = safeSize * 0.115;
  const lakeSafeR = lakeRadius + 6.0;
  const edgeMargin = 18.0;

  const isInsideLake = (x: number, z: number, extraPad: number = 0): boolean =>
    Math.hypot(x, z) < lakeSafeR + extraPad;

  const isBuildingInWater = (b: SerializedBuilding): boolean => {
    const cx = b.position[0];
    const cz = b.position[2];
    const cornerR = Math.hypot(b.width || 10, b.length || 10) * 0.5 + 1.5;
    if (isInsideLake(cx, cz, cornerR)) return true;
    const hw = (b.width || 10) * 0.5;
    const hl = (b.length || 10) * 0.5;
    const rot = b.rotationY || 0;
    const cosR = Math.cos(rot);
    const sinR = Math.sin(rot);
    const corners: Array<[number, number]> = [
      [-hw, -hl],
      [hw, -hl],
      [hw, hl],
      [-hw, hl],
    ];
    for (const [lx, lz] of corners) {
      const wx = cx + lx * cosR + lz * sinR;
      const wz = cz - lx * sinR + lz * cosR;
      if (isInsideLake(wx, wz, 1.5)) return true;
      const rNorm = Math.hypot(wx, wz) / half;
      const nz = wz / half;
      if (rNorm > 0.78 && nz > 0.45) return true;
    }
    return false;
  };

  let needsShift = false;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const n of data.roads.nodes) {
    if (n.z < minZ) minZ = n.z;
    if (n.z > maxZ) maxZ = n.z;
    if (isInsideLake(n.x, n.z, 0)) needsShift = true;
  }
  for (const b of data.buildings) {
    const hr = Math.hypot(b.width || 10, b.length || 10) * 0.5;
    if (b.position[2] - hr < minZ) minZ = b.position[2] - hr;
    if (b.position[2] + hr > maxZ) maxZ = b.position[2] + hr;
    if (isBuildingInWater(b)) needsShift = true;
  }

  if (!needsShift) {
    return data;
  }

  // Shift layout northward (-Z) onto the dry caldera lakeshore/rim terrace
  const targetShiftZ = Number.isFinite(maxZ) ? -(lakeSafeR + 4.0 + maxZ) : 0;
  const minAllowedShiftZ = Number.isFinite(minZ) ? -half + edgeMargin - minZ : targetShiftZ;
  const shiftZ = minAllowedShiftZ < 0 ? Math.max(minAllowedShiftZ, targetShiftZ) : 0;

  if (shiftZ !== 0) {
    for (const n of data.roads.nodes) {
      n.z = Math.round((n.z + shiftZ) * 10) / 10;
    }
    for (const e of data.roads.edges) {
      e.controlPoints = e.controlPoints.map((cp) => [
        cp[0],
        cp[1],
        Math.round((cp[2] + shiftZ) * 10) / 10,
      ]);
    }
    for (const b of data.buildings) {
      b.position = [
        b.position[0],
        b.position[1],
        Math.round((b.position[2] + shiftZ) * 10) / 10,
      ];
    }
    if (data.lots) {
      for (const l of data.lots) {
        l.position = [
          l.position[0],
          l.position[1],
          Math.round((l.position[2] + shiftZ) * 10) / 10,
        ];
      }
    }
    if (data.landscape) {
      for (const it of data.landscape) {
        it.position = [
          it.position[0],
          it.position[1],
          Math.round((it.position[2] + shiftZ) * 10) / 10,
        ];
      }
    }
  }

  // Prune any remaining road nodes, edges, buildings, lots, or landscape items overlapping the central lake
  const validNodeIds = new Set<string>();
  data.roads.nodes = data.roads.nodes.filter((n) => {
    const rNorm = Math.hypot(n.x, n.z) / half;
    const nz = n.z / half;
    if (isInsideLake(n.x, n.z, 0) || (rNorm > 0.78 && nz > 0.45)) return false;
    validNodeIds.add(n.id);
    return true;
  });

  const edgeCrossesLake = (e: SerializedRoadEdge): boolean => {
    if (!e.controlPoints || e.controlPoints.length < 2) return true;
    const p0 = e.controlPoints[0];
    const pEnd = e.controlPoints[e.controlPoints.length - 1];
    for (let s = 0; s <= 6; s++) {
      const t = s / 6;
      const sx = p0[0] + (pEnd[0] - p0[0]) * t;
      const sz = p0[2] + (pEnd[2] - p0[2]) * t;
      if (isInsideLake(sx, sz, 0)) return true;
    }
    return false;
  };

  data.roads.edges = data.roads.edges.filter(
    (e) =>
      validNodeIds.has(e.startNodeId) &&
      validNodeIds.has(e.endNodeId) &&
      !edgeCrossesLake(e)
  );
  const keptEdgeIds = new Set(data.roads.edges.map((e) => e.id));
  for (const n of data.roads.nodes) {
    n.connectedEdgeIds = n.connectedEdgeIds.filter((eid) => keptEdgeIds.has(eid));
  }
  // Remove orphaned nodes that lost all edges
  const usedNodeIds = new Set<string>();
  for (const e of data.roads.edges) {
    usedNodeIds.add(e.startNodeId);
    usedNodeIds.add(e.endNodeId);
  }
  data.roads.nodes = data.roads.nodes.filter((n) => usedNodeIds.has(n.id));

  data.buildings = data.buildings.filter((b) => !isBuildingInWater(b));
  if (data.lots) {
    data.lots = data.lots.filter((l) => !isInsideLake(l.position[0], l.position[2], 2.0));
  }
  if (data.landscape) {
    data.landscape = data.landscape.filter((it) => !isInsideLake(it.position[0], it.position[2], 2.0));
  }

  return data;
}

export function createCustomMapCityData(
  config: CustomMapConfig,
  terrain?: Terrain,
  roadManager?: RoadManager,
  landscapeManager?: LandscapeManager
): CitySaveData | null {
  const title = config.cityName?.trim() || 'Kota Tropis Nusantara';
  let result: CitySaveData | null = null;
  if (config.layoutTemplate === 'blank_canvas') {
    result = null;
  } else if (config.layoutTemplate === 'malioboro_corridor') {
    const data = createMalioboroMapData(terrain, roadManager, landscapeManager);
    data.cityTitle = title;
    result = applyArchitecturalStyleToSaveData(data, config.architecturalStyle);
  } else if (config.layoutTemplate === 'modern_grid') {
    const data = createModernGridMapData();
    data.cityTitle = title;
    result = applyArchitecturalStyleToSaveData(data, config.architecturalStyle);
  } else if (config.layoutTemplate === 'radial_boulevard') {
    result = buildRadialBoulevardData({ ...config, cityName: title });
  } else if (config.layoutTemplate === 'waterfront_coastal') {
    result = buildWaterfrontCoastalData({ ...config, cityName: title });
  }

  if (result) {
    const resolvedMapSize =
      typeof config.mapSize === 'number' && config.mapSize >= 400
        ? Math.min(MAX_MAP_SIZE_METERS, Math.round(config.mapSize))
        : 400;
    if (typeof config.mapSize === 'number' && config.mapSize >= 400) {
      result.mapSize = resolvedMapSize;
    }
    if (config.geographicPreset === 'caldera_lake') {
      result = relocateLayoutForCalderaLake(result, resolvedMapSize);
    }
    if (config.gameMode) {
      result.gameMode = config.gameMode;
    }
  }
  if (result && result.landscape && terrain && typeof terrain.getHeightAt === 'function') {
    for (const item of result.landscape) {
      item.position = [
        item.position[0],
        terrain.getHeightAt(item.position[0], item.position[2]),
        item.position[2],
      ];
    }
  }
  if (landscapeManager && terrain) {
    landscapeManager.resnapAllPropsToTerrain(terrain, roadManager);
  }
  return result;
}

/**
 * Deterministic pseudo-random tree layout shared between Live Preview & 3D Engine.
 */
export function generateDeterministicTreeCandidates(count: number, maxRadius: number = 115): Array<{
  x: number;
  z: number;
  rotY: number;
  scale: number;
}> {
  const out: Array<{ x: number; z: number; rotY: number; scale: number }> = [];
  let seed = 42197;
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  for (let i = 0; i < count * 3; i++) {
    const a = nextRand() * Math.PI * 2;
    const r = 12 + Math.sqrt(nextRand()) * (maxRadius - 12);
    out.push({
      x: Math.cos(a) * r,
      z: Math.sin(a) * r,
      rotY: nextRand() * Math.PI * 2,
      scale: 0.85 + nextRand() * 0.4,
    });
  }
  return out;
}

export function generateErodedTerrainViaWasm(
  contourStyle: number,
  erosionDroplets: number = 1200,
  seed: number = 2026
): { vertCount: number; minH: number; maxH: number; meanSlopeDeg: number } | null {
  const inst = WasmCoreBridge.getShared();
  if (!inst || typeof inst.exports.map_gen_erode_terrain !== 'function') {
    return null;
  }
  const ex = inst.exports;
  ex.map_gen_reset();
  const vertCount = ex.map_gen_erode_terrain(contourStyle, erosionDroplets, seed);
  return {
    vertCount,
    minH: ex.map_gen_min_h(),
    maxH: ex.map_gen_max_h(),
    meanSlopeDeg: ex.map_gen_mean_slope(),
  };
}
