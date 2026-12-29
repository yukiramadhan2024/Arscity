import {
  CitySaveData,
  SerializedRoadNode,
  SerializedRoadEdge,
  SerializedBuilding,
  SerializedLot,
  SerializedLandscapeItem,
} from '../io/CitySerializer';
import type { Terrain } from './Terrain';
import type { RoadManager } from '../roads/RoadManager';
import type { LandscapeManager } from './LandscapeManager';
import type { RoadType } from '../roads/RoadTypes';

interface EdgeBlueprint {
  id: string;
  startNodeId: string;
  endNodeId: string;
  type: RoadType;
  startElevationOffset: number;
  endElevationOffset: number;
  hasTrees?: boolean;
  hasStreetLights?: boolean;
}

/**
 * SimpangLayangPreset.ts
 *
 * Preset "Koridor Simpang Layang Nusantara" untuk Arscity v12.0.
 * Simpang Susun 3-Lapis (0m Bundaran & Arteri +6,5m Layang Lv.1 +12,5m Cable-Stayed Lv.2)
 * lengkap dengan ramp landai (>= 40,8m), T-junction layang, portal straddle-bent otomatis,
 * distrik arsitektur Nusantara, kavling aktif, dan koridor hijau bebas tabrakan.
 */
export function createSimpangLayangMapData(
  terrain?: Terrain,
  roadManager?: RoadManager,
  landscapeManager?: LandscapeManager
): CitySaveData {
  // 1. Road Nodes across 3 vertical layers (0m, +6.5m, +12.5m)
  const nodes: SerializedRoadNode[] = [
    // Layer 0 (0m): Central Bundaran & E-W / N-S Ground Arterials
    {
      id: 'sl_g_0_0',
      x: 0,
      y: 0,
      z: 0,
      connectedEdgeIds: [],
      elevationOffset: 0,
      isRoundabout: true,
      roundaboutRadius: 14,
    },
    { id: 'sl_g_w175_0', x: -175, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_w150_0', x: -150, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_w105_0', x: -105, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e105_0', x: 105, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e150_0', x: 150, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e175_0', x: 175, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 0 },

    { id: 'sl_g_0_n175', x: 0, y: 0, z: -175, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_0_n108', x: 0, y: 0, z: -108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_0_s108', x: 0, y: 0, z: 108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_0_s175', x: 0, y: 0, z: 175, connectedEdgeIds: [], elevationOffset: 0 },

    // Layer 0 (0m): Outer Collector Distributor Ring & Ramp-Toe Bays
    { id: 'sl_g_w105_n108', x: -105, y: 0, z: -108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_w26_n108', x: -26, y: 0, z: -108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e105_n108', x: 105, y: 0, z: -108, connectedEdgeIds: [], elevationOffset: 0 },

    { id: 'sl_g_w105_s108', x: -105, y: 0, z: 108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e26_s108', x: 26, y: 0, z: 108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e105_s108', x: 105, y: 0, z: 108, connectedEdgeIds: [], elevationOffset: 0 },

    { id: 'sl_g_w105_n45', x: -105, y: 0, z: -45, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_w48_n45', x: -48, y: 0, z: -45, connectedEdgeIds: [], elevationOffset: 0 },

    { id: 'sl_g_w150_n26', x: -150, y: 0, z: -26, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_w150_n108', x: -150, y: 0, z: -108, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e150_s26', x: 150, y: 0, z: 26, connectedEdgeIds: [], elevationOffset: 0 },
    { id: 'sl_g_e150_s108', x: 150, y: 0, z: 108, connectedEdgeIds: [], elevationOffset: 0 },

    // Layer 1 (+6.5m): N-S Flyover Lv.1 + Elevated T-Junctions + Mid-Ramp Landing Nodes
    { id: 'sl_l1_0_n60', x: 0, y: 0, z: -60, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_0_n45', x: 0, y: 0, z: -45, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_0_s24', x: 0, y: 0, z: 24, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_0_s60', x: 0, y: 0, z: 60, connectedEdgeIds: [], elevationOffset: 6.5 },

    { id: 'sl_l1_w26_n60', x: -26, y: 0, z: -60, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_e26_s60', x: 26, y: 0, z: 60, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_w105_n26', x: -105, y: 0, z: -26, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_e105_s26', x: 105, y: 0, z: 26, connectedEdgeIds: [], elevationOffset: 6.5 },
    { id: 'sl_l1_w36_s42', x: -36, y: 0, z: 42, connectedEdgeIds: [], elevationOffset: 6.5 },

    // Layer 2 (+12.5m): E-W Cable-Stayed Flyover Lv.2 (130m continuous span)
    { id: 'sl_l2_w65_0', x: -65, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 12.5 },
    { id: 'sl_l2_e65_0', x: 65, y: 0, z: 0, connectedEdgeIds: [], elevationOffset: 12.5 },
  ];

  const nodeById = new Map<string, SerializedRoadNode>();
  for (const n of nodes) {
    nodeById.set(n.id, n);
  }

  const edgeBlueprints: EdgeBlueprint[] = [
    // Layer 0 (0m): E-W Ground Arterial
    { id: 'edge_g_ew_1', startNodeId: 'sl_g_w175_0', endNodeId: 'sl_g_w150_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ew_2', startNodeId: 'sl_g_w150_0', endNodeId: 'sl_g_w105_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ew_3', startNodeId: 'sl_g_w105_0', endNodeId: 'sl_g_0_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ew_4', startNodeId: 'sl_g_0_0', endNodeId: 'sl_g_e105_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ew_5', startNodeId: 'sl_g_e105_0', endNodeId: 'sl_g_e150_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ew_6', startNodeId: 'sl_g_e150_0', endNodeId: 'sl_g_e175_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    // Layer 0 (0m): N-S Ground Arterial
    { id: 'edge_g_ns_1', startNodeId: 'sl_g_0_n175', endNodeId: 'sl_g_0_n108', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ns_2', startNodeId: 'sl_g_0_n108', endNodeId: 'sl_g_0_0', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ns_3', startNodeId: 'sl_g_0_0', endNodeId: 'sl_g_0_s108', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ns_4', startNodeId: 'sl_g_0_s108', endNodeId: 'sl_g_0_s175', type: 'arterial', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    // Layer 0 (0m): Collector Distributor Ring
    { id: 'edge_g_ring_n1', startNodeId: 'sl_g_w105_n108', endNodeId: 'sl_g_w26_n108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ring_n2', startNodeId: 'sl_g_w26_n108', endNodeId: 'sl_g_0_n108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_g_ring_n3', startNodeId: 'sl_g_0_n108', endNodeId: 'sl_g_e105_n108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    { id: 'edge_g_ring_s1', startNodeId: 'sl_g_w105_s108', endNodeId: 'sl_g_0_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ring_s2', startNodeId: 'sl_g_0_s108', endNodeId: 'sl_g_e26_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_g_ring_s3', startNodeId: 'sl_g_e26_s108', endNodeId: 'sl_g_e105_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    { id: 'edge_g_ring_w1', startNodeId: 'sl_g_w105_n108', endNodeId: 'sl_g_w105_n45', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ring_w2', startNodeId: 'sl_g_w105_n45', endNodeId: 'sl_g_w105_0', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_g_ring_w3', startNodeId: 'sl_g_w105_0', endNodeId: 'sl_g_w105_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    { id: 'edge_g_ring_e1', startNodeId: 'sl_g_e105_n108', endNodeId: 'sl_g_e105_0', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_ring_e2', startNodeId: 'sl_g_e105_0', endNodeId: 'sl_g_e105_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    // Layer 0 (0m): Collector Bays Connecting Ramps Cleanly Outside 26m Arterials
    { id: 'edge_g_bay_nw', startNodeId: 'sl_g_w105_n45', endNodeId: 'sl_g_w48_n45', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_g_bay_w1', startNodeId: 'sl_g_w150_n26', endNodeId: 'sl_g_w150_0', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_g_bay_w2', startNodeId: 'sl_g_w150_n26', endNodeId: 'sl_g_w150_n108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_bay_w3', startNodeId: 'sl_g_w150_n108', endNodeId: 'sl_g_w105_n108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    { id: 'edge_g_bay_e1', startNodeId: 'sl_g_e150_s26', endNodeId: 'sl_g_e150_0', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_g_bay_e2', startNodeId: 'sl_g_e150_s26', endNodeId: 'sl_g_e150_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },
    { id: 'edge_g_bay_e3', startNodeId: 'sl_g_e150_s108', endNodeId: 'sl_g_e105_s108', type: 'collector', startElevationOffset: 0, endElevationOffset: 0, hasTrees: true },

    // Layer 1 (+6.5m): N-S Flyover Lv.1 Over Bundaran (0, 0) + Elevated T-Junctions + Gentle Ramps
    { id: 'edge_l1_ns_1', startNodeId: 'sl_l1_0_n60', endNodeId: 'sl_l1_0_n45', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l1_ns_2', startNodeId: 'sl_l1_0_n45', endNodeId: 'sl_l1_0_s24', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l1_ns_3', startNodeId: 'sl_l1_0_s24', endNodeId: 'sl_l1_0_s60', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 6.5, hasTrees: false },

    { id: 'edge_l1_ramp_nw', startNodeId: 'sl_g_w48_n45', endNodeId: 'sl_l1_0_n45', type: 'collector', startElevationOffset: 0, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l1_slip_n_arm', startNodeId: 'sl_l1_0_n60', endNodeId: 'sl_l1_w26_n60', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l1_slip_n', startNodeId: 'sl_l1_w26_n60', endNodeId: 'sl_g_w26_n108', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 0, hasTrees: false },
    { id: 'edge_l1_slip_s_arm', startNodeId: 'sl_l1_0_s60', endNodeId: 'sl_l1_e26_s60', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l1_slip_s', startNodeId: 'sl_l1_e26_s60', endNodeId: 'sl_g_e26_s108', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 0, hasTrees: false },

    // Layer 2 (+12.5m): E-W Cable-Stayed Flyover Lv.2 (130m Continuous Span > 70m) Over Both Bundaran & Lv.1
    { id: 'edge_l2_main', startNodeId: 'sl_l2_w65_0', endNodeId: 'sl_l2_e65_0', type: 'collector', startElevationOffset: 12.5, endElevationOffset: 12.5, hasTrees: false },

    // Layer 2 -> Layer 1 -> Layer 0 Gentle Offset Slip-Ramps & Connector
    { id: 'edge_l2_ramp_w1', startNodeId: 'sl_l2_w65_0', endNodeId: 'sl_l1_w105_n26', type: 'collector', startElevationOffset: 12.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l2_ramp_w2', startNodeId: 'sl_l1_w105_n26', endNodeId: 'sl_g_w150_n26', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 0, hasTrees: false },

    { id: 'edge_l2_ramp_e1', startNodeId: 'sl_l2_e65_0', endNodeId: 'sl_l1_e105_s26', type: 'collector', startElevationOffset: 12.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l2_ramp_e2', startNodeId: 'sl_l1_e105_s26', endNodeId: 'sl_g_e150_s26', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 0, hasTrees: false },

    { id: 'edge_l2_conn_1', startNodeId: 'sl_l2_w65_0', endNodeId: 'sl_l1_w36_s42', type: 'collector', startElevationOffset: 12.5, endElevationOffset: 6.5, hasTrees: false },
    { id: 'edge_l2_conn_2', startNodeId: 'sl_l1_w36_s42', endNodeId: 'sl_l1_0_s24', type: 'collector', startElevationOffset: 6.5, endElevationOffset: 6.5, hasTrees: false },
  ];

  // 2. Build SerializedRoadEdge[] and sync connectedEdgeIds
  const edges: SerializedRoadEdge[] = edgeBlueprints.map((bp) => {
    const startNode = nodeById.get(bp.startNodeId)!;
    const endNode = nodeById.get(bp.endNodeId)!;
    startNode.connectedEdgeIds.push(bp.id);
    endNode.connectedEdgeIds.push(bp.id);

    const maxElev = Math.max(bp.startElevationOffset, bp.endElevationOffset);
    const isRamp = Math.abs(bp.startElevationOffset - bp.endElevationOffset) > 0.5;
    const isFlyover = maxElev > 0.5;
    const length = Number(Math.hypot(endNode.x - startNode.x, endNode.z - startNode.z).toFixed(3));

    return {
      id: bp.id,
      startNodeId: bp.startNodeId,
      endNodeId: bp.endNodeId,
      type: bp.type,
      controlPoints: [
        [startNode.x, 0, startNode.z],
        [endNode.x, 0, endNode.z],
      ],
      length,
      elevationOffset: maxElev,
      startElevationOffset: bp.startElevationOffset,
      endElevationOffset: bp.endElevationOffset,
      isFlyover,
      isRamp,
      customProfile: {
        hasTrees: Boolean(bp.hasTrees) && !isFlyover,
        hasStreetLights: bp.hasStreetLights !== false,
      },
    };
  });

  // 3. Surrounding Nusantara Urban Districts (Lots & Buildings strictly clear of all roads & ramps)
  const lots: SerializedLot[] = [
    {
      id: 'sl_lot_ne_plaza',
      name: 'Kavling Menara Sentral Timur Laut',
      zone: 'commercial',
      position: [58, 0, -58],
      width: 48,
      length: 48,
      areaM2: 2304,
      gsbDistanceM: 5.0,
    },
    {
      id: 'sl_lot_se_mall',
      name: 'Kavling Pusat Niaga Nusantara',
      zone: 'commercial',
      position: [64, 0, 68],
      width: 44,
      length: 44,
      areaM2: 1936,
      gsbDistanceM: 5.0,
    },
    {
      id: 'sl_lot_sw_civic',
      name: 'Kavling Balai Budaya & Perpustakaan',
      zone: 'public_facility',
      position: [-62, 0, 68],
      width: 48,
      length: 44,
      areaM2: 2112,
      gsbDistanceM: 5.0,
    },
    {
      id: 'sl_lot_nw_hotel',
      name: 'Kavling Hotel & Coworking Barat Laut',
      zone: 'mixed_use',
      position: [-68, 0, -78],
      width: 42,
      length: 34,
      areaM2: 1428,
      gsbDistanceM: 4.5,
    },
    {
      id: 'sl_lot_ne_outer',
      name: 'Kavling Apartemen Koridor Timur',
      zone: 'residential',
      position: [148, 0, -56],
      width: 46,
      length: 48,
      areaM2: 2208,
      gsbDistanceM: 5.0,
    },
    {
      id: 'sl_lot_sw_south',
      name: 'Kavling Hunian Tropis Selatan',
      zone: 'residential',
      position: [-58, 0, 146],
      width: 56,
      length: 42,
      areaM2: 2352,
      gsbDistanceM: 5.0,
    },
    {
      id: 'sl_lot_se_south',
      name: 'Kavling Ruko & Kafe Tenggara',
      zone: 'commercial',
      position: [68, 0, 146],
      width: 52,
      length: 42,
      areaM2: 2184,
      gsbDistanceM: 4.5,
    },
    {
      id: 'sl_lot_ne_north',
      name: 'Kavling Kawasan Perkantoran Utara',
      zone: 'office',
      position: [58, 0, -146],
      width: 50,
      length: 42,
      areaM2: 2100,
      gsbDistanceM: 5.0,
    },
  ];

  const buildings: SerializedBuilding[] = [
    {
      id: 'sl_bld_office_ne',
      presetKey: 'office_tower',
      name: 'Menara Simpang Nusantara',
      category: 'commercial',
      position: [58, 0, -58],
      rotationY: -Math.PI * 0.75,
      width: 24,
      length: 24,
      floorCount: 7,
      floorHeight: 3.8,
      roofType: 'flat',
      roofOverhang: 0.8,
      wallMaterial: 'glass',
      wallColor: '#DBF2FC',
      roofMaterial: 'metal',
      lotId: 'sl_lot_ne_plaza',
    },
    {
      id: 'sl_bld_mall_se',
      presetKey: 'mall_grand_atrium',
      name: 'Atrium Niaga Simpang Layang',
      category: 'commercial',
      position: [64, 0, 68],
      rotationY: -Math.PI * 0.25,
      width: 26,
      length: 22,
      floorCount: 3,
      floorHeight: 4.4,
      roofType: 'flat',
      roofOverhang: 1.4,
      wallMaterial: 'plaster',
      wallColor: '#EFF8FD',
      roofMaterial: 'concrete',
      lotId: 'sl_lot_se_mall',
    },
    {
      id: 'sl_bld_joglo_sw',
      presetKey: 'joglo',
      name: 'Pendopo Budaya Simpang Susun',
      category: 'public',
      position: [-54, 0, 68],
      rotationY: Math.PI * 0.25,
      width: 18,
      length: 20,
      floorCount: 1,
      floorHeight: 5.2,
      roofType: 'joglo',
      roofOverhang: 2.2,
      wallMaterial: 'wood',
      wallColor: '#78350F',
      roofMaterial: 'clay_tile',
      lotId: 'sl_lot_sw_civic',
    },
    {
      id: 'sl_bld_library_sw',
      presetKey: 'perpustakaan_daerah',
      name: 'Perpustakaan Kota Nusantara',
      category: 'public',
      position: [-78, 0, 68],
      rotationY: Math.PI / 2,
      width: 16,
      length: 18,
      floorCount: 2,
      floorHeight: 4.2,
      roofType: 'hip',
      roofOverhang: 1.4,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
      lotId: 'sl_lot_sw_civic',
    },
    {
      id: 'sl_bld_hotel_nw',
      presetKey: 'boutique_hotel_jogja',
      name: 'Hotel Butik Nusantara Barat',
      category: 'commercial',
      position: [-68, 0, -78],
      rotationY: Math.PI,
      width: 22,
      length: 16,
      floorCount: 4,
      floorHeight: 3.6,
      roofType: 'hip',
      roofOverhang: 1.2,
      wallMaterial: 'plaster',
      wallColor: '#FEF3C7',
      roofMaterial: 'clay_tile',
      lotId: 'sl_lot_nw_hotel',
    },
    {
      id: 'sl_bld_apartment_ne_outer',
      presetKey: 'apartment',
      name: 'Apartemen Taman Layang Timur',
      category: 'residential',
      position: [148, 0, -56],
      rotationY: -Math.PI / 2,
      width: 22,
      length: 30,
      floorCount: 5,
      floorHeight: 3.8,
      roofType: 'flat',
      roofOverhang: 0.8,
      wallMaterial: 'plaster',
      wallColor: '#F1F5F9',
      roofMaterial: 'concrete',
      lotId: 'sl_lot_ne_outer',
    },
    {
      id: 'sl_bld_villa_sw_1',
      presetKey: 'house_2fl',
      name: 'Hunian Tropis Selatan A',
      category: 'residential',
      position: [-46, 0, 146],
      rotationY: Math.PI,
      width: 12,
      length: 16,
      floorCount: 2,
      floorHeight: 3.8,
      roofType: 'hip',
      roofOverhang: 1.2,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'clay_tile',
      lotId: 'sl_lot_sw_south',
    },
    {
      id: 'sl_bld_villa_sw_2',
      presetKey: 'house_2fl',
      name: 'Hunian Tropis Selatan B',
      category: 'residential',
      position: [-70, 0, 146],
      rotationY: Math.PI,
      width: 12,
      length: 16,
      floorCount: 2,
      floorHeight: 3.8,
      roofType: 'gable',
      roofOverhang: 1.2,
      wallMaterial: 'plaster',
      wallColor: '#EFF8FD',
      roofMaterial: 'clay_tile',
      lotId: 'sl_lot_sw_south',
    },
    {
      id: 'sl_bld_ruko_se_1',
      presetKey: 'ruko_3fl',
      name: 'Ruko Koridor Selatan #1',
      category: 'commercial',
      position: [56, 0, 146],
      rotationY: Math.PI,
      width: 12,
      length: 16,
      floorCount: 3,
      floorHeight: 3.8,
      roofType: 'flat',
      roofOverhang: 0.7,
      wallMaterial: 'plaster',
      wallColor: '#F8FAFC',
      roofMaterial: 'concrete',
      lotId: 'sl_lot_se_south',
    },
    {
      id: 'sl_bld_cafe_se_2',
      presetKey: 'cafe_minimalis_kaca',
      name: 'Kafe Kaca Simpang Layang',
      category: 'commercial',
      position: [78, 0, 146],
      rotationY: Math.PI,
      width: 14,
      length: 16,
      floorCount: 1,
      floorHeight: 4.5,
      roofType: 'flat',
      roofOverhang: 1.4,
      wallMaterial: 'glass',
      wallColor: '#FFFFFF',
      roofMaterial: 'metal',
      lotId: 'sl_lot_se_south',
    },
    {
      id: 'sl_bld_coworking_ne_north',
      presetKey: 'coworking_hub_tropis',
      name: 'Hub Inovasi Arsitektur Utara',
      category: 'commercial',
      position: [58, 0, -146],
      rotationY: 0,
      width: 20,
      length: 18,
      floorCount: 3,
      floorHeight: 3.9,
      roofType: 'flat',
      roofOverhang: 1.0,
      wallMaterial: 'plaster',
      wallColor: '#E2E8F0',
      roofMaterial: 'metal',
      lotId: 'sl_lot_ne_north',
    },
  ];

  // 4. Lush Nusantara Trees & Green Parks Placed Outside All Road & Ramp Corridors
  const landscape: SerializedLandscapeItem[] = [
    // NE Inner Park & Plaza Trees
    { id: 'sl_tree_ne_1', type: 'tree_tabebuya_pink', position: [30, 0, -34], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_ne_2', type: 'tree_tabebuya_gold', position: [30, 0, -76], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_ne_3', type: 'tree_asam_jawa', position: [84, 0, -34], width: 6.0, length: 6.0, radius: 3.0 },
    { id: 'sl_tree_ne_4', type: 'tree_flamboyan', position: [84, 0, -76], width: 6.5, length: 6.5, radius: 3.2 },
    { id: 'sl_lawn_ne_1', type: 'grass_garden', position: [34, 0, -56], width: 12, length: 16 },

    // SE Inner Block Trees
    { id: 'sl_tree_se_1', type: 'tree_tabebuya_gold', position: [38, 0, 52], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_se_2', type: 'tree_tabebuya_pink', position: [86, 0, 52], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_se_3', type: 'tree_asam_jawa', position: [44, 0, 88], width: 6.0, length: 6.0, radius: 3.0 },
    { id: 'sl_tree_se_4', type: 'tree_flamboyan', position: [86, 0, 88], width: 6.5, length: 6.5, radius: 3.2 },

    // SW Cultural Garden Trees
    { id: 'sl_tree_sw_1', type: 'tree_banyan_kurung', position: [-32, 0, 56], width: 8.5, length: 8.5, radius: 4.2 },
    { id: 'sl_tree_sw_2', type: 'tree_frangipani', position: [-34, 0, 84], width: 4.5, length: 4.5, radius: 2.2 },
    { id: 'sl_tree_sw_3', type: 'tree_tabebuya_pink', position: [-88, 0, 48], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_sw_4', type: 'tree_asam_jawa', position: [-88, 0, 88], width: 6.0, length: 6.0, radius: 3.0 },
    { id: 'sl_lawn_sw_1', type: 'grass_garden', position: [-34, 0, 70], width: 12, length: 14 },

    // NW Outer Green Belt
    { id: 'sl_tree_nw_1', type: 'tree_tabebuya_gold', position: [-44, 0, -82], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_nw_2', type: 'tree_asam_jawa', position: [-90, 0, -78], width: 6.0, length: 6.0, radius: 3.0 },
    { id: 'sl_tree_nw_3', type: 'tree_flamboyan', position: [-130, 0, -68], width: 6.5, length: 6.5, radius: 3.2 },
    { id: 'sl_tree_nw_4', type: 'tree_tabebuya_pink', position: [-130, 0, -86], width: 5.5, length: 5.5, radius: 2.8 },

    // Outer Perimeter Green Buffers (North / South / East / West)
    { id: 'sl_tree_perim_1', type: 'tree_tabebuya_pink', position: [-58, 0, -146], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_perim_2', type: 'tree_asam_jawa', position: [-82, 0, -146], width: 6.0, length: 6.0, radius: 3.0 },
    { id: 'sl_tree_perim_3', type: 'tree_flamboyan', position: [34, 0, -146], width: 6.5, length: 6.5, radius: 3.2 },
    { id: 'sl_tree_perim_4', type: 'tree_tabebuya_gold', position: [84, 0, -146], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_perim_5', type: 'tree_tabebuya_pink', position: [148, 0, -88], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_perim_6', type: 'tree_asam_jawa', position: [148, 0, -24], width: 6.0, length: 6.0, radius: 3.0 },
    { id: 'sl_tree_perim_7', type: 'tree_flamboyan', position: [-144, 0, 58], width: 6.5, length: 6.5, radius: 3.2 },
    { id: 'sl_tree_perim_8', type: 'tree_tabebuya_gold', position: [-144, 0, 88], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_perim_9', type: 'tree_tabebuya_pink', position: [36, 0, 146], width: 5.5, length: 5.5, radius: 2.8 },
    { id: 'sl_tree_perim_10', type: 'tree_asam_jawa', position: [-28, 0, 146], width: 6.0, length: 6.0, radius: 3.0 },
  ];

  if (terrain && typeof terrain.getHeightAt === 'function') {
    for (const item of landscape) {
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

  return {
    version: '2.0.0',
    cityTitle: 'Koridor Simpang Layang Nusantara',
    timestamp: Date.now(),
    environment: {
      timeOfDay: 16.25,
      dayOfYear: 172,
      weather: 'clear',
    },
    roads: {
      nodes,
      edges,
    },
    buildings,
    lots,
    landscape,
    displaySettings: {},
  };
}
