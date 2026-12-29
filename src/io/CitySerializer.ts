import * as THREE from 'three';
import { Engine } from '../core/engine/Engine';
import { RoadType, RoadEdge, RoadNode } from '../roads/RoadTypes';
import { BuildingInstance } from '../buildings/PrefabTypes';
import { CustomBuilding, FloorDefinition, RoofDefinition, WallSegment } from '../buildings/CustomBuildingModel';
import { CustomBuildingMeshBuilder } from '../buildings/CustomBuildingMeshBuilder';
import { LotParcel, ZoneType } from '../zones/ZoneTypes';
import { WeatherType } from '../world/WeatherSystem';
import { WasmCoreBridge } from '../wasm/WasmCoreBridge';
import type { GameMode } from '../world/MapCustomGenerator';
import type { SerializedManualTransitStop } from '../simulation/TransitWalkabilitySystem';
import type { SerializedRailNetwork } from '../simulation/RailTransitSystem';
import type { SerializedCinematicKeyframe } from '../core/engine/CinematicDroneController';
import {
  blenderAssetManager,
  type BlenderAssetManifest,
} from '../assets/BlenderAssetManager';

export interface SerializedRoadNode {
  id: string;
  x: number;
  y: number;
  z: number;
  connectedEdgeIds: string[];
  elevationOffset?: number;
  isRoundabout?: boolean;
  roundaboutRadius?: number;
}

export interface SerializedRoadEdge {
  id: string;
  startNodeId: string;
  endNodeId: string;
  type: RoadType;
  controlPoints: [number, number, number][];
  length: number;
  elevationOffset?: number;
  startElevationOffset?: number;
  endElevationOffset?: number;
  isFlyover?: boolean;
  isRamp?: boolean;
  customProfile?: {
    hasTrees?: boolean;
    hasStreetLights?: boolean;
  };
}

export interface SerializedBuilding {
  id: string;
  presetKey: string;
  name: string;
  category: string;
  position: [number, number, number];
  rotationY: number;
  width: number;
  length: number;
  floorCount: number;
  floorHeight: number;
  roofType: string;
  roofOverhang: number;
  wallMaterial: string;
  wallColor: string;
  roofMaterial: string;
  lotId?: string;
  isCustom?: boolean;
  footprintPolygon?: [number, number][]; // optional polygon for non-rectangular prefabs
  floors?: any[];
  customRoof?: any;
  archetype?: string;
  hasSolarPV?: boolean;
  customColor?: string;
  wallTexture?: string;
  interiorVariant?: string;
  architecturalStyle?: string;
  massingShape?: string;
  windowStyle?: string;
  hasBalcony?: boolean;
  hasSunLouvers?: boolean;
  hasVerticalGarden?: boolean;
  hasFrontArcade?: boolean;
  useBasePlinthMaterial?: boolean;
  baseMaterial?: string;
  mullionColor?: string;
  hasSkylight?: boolean;
  placedFurniture?: any[];
  floorMaterial?: string;
  paintedWallSurfaces?: Record<string, string>;
  paintedWallMaterials?: Record<string, string>;
  apronDepth?: number;
  foundationSkirtDepth?: number;
  parkingPolicy?: string;
  userData?: Record<string, any>;
}

export interface SerializedCustomBuilding {
  id: string;
  name: string;
  position: [number, number, number];
  rotationY: number;
  plinthHeight: number;
  floors: {
    floorIndex: number;
    height: number;
    footprint: [number, number][];
    walls: {
      wallIndex: number;
      openings: {
        id: string;
        type: string;
        positionRatio: number;
        width: number;
        height: number;
        sillHeight: number;
      }[];
    }[];
  }[];
  roof: {
    type: string;
    pitchAngle: number;
    overhang: number;
    material: string;
  };
  wallMaterial: string;
  wallColor: string;
  lotId?: string;
  massingShape?: string;
  windowStyle?: string;
  hasBalcony?: boolean;
  hasSunLouvers?: boolean;
  hasVerticalGarden?: boolean;
  hasFrontArcade?: boolean;
  useBasePlinthMaterial?: boolean;
  baseMaterial?: string;
  mullionColor?: string;
  hasSkylight?: boolean;
}

export interface SerializedLot {
  id: string;
  name: string;
  zone: ZoneType;
  position: [number, number, number];
  width: number;
  length: number;
  areaM2: number;
  gsbDistanceM?: number;
  rotationY?: number;
  frontEdgeIndex?: number;
  polygon?: [number, number][];
  userData?: Record<string, any>;
}

export interface SerializedLandscapeItem {
  id: string;
  type: string;
  position: [number, number, number];
  scale?: number;
  width?: number;
  length?: number;
  radius?: number;
  rotationY?: number;
}

export interface SerializedLakeBasin {
  x: number;
  z: number;
  radius: number;
  waterLevelY: number;
}

export interface SerializedTerrainData {
  size: number;
  segments: number;
  geographicPreset?: string;
  lakeBasins?: SerializedLakeBasin[];
  indices?: number[];
  heights: number[];
}

export interface SerializedRiverSegment {
  id: string;
  startNodeId: string;
  endNodeId: string;
  type: 'small_canal' | 'urban_river' | 'wide_river';
  controlPoints: [number, number, number][];
  length: number;
}

export interface SerializedDisplaySettings {
  themeMode?: string;
  graphicsQuality?: string;
  glassOpacity?: number;
  textScale?: number;
}

export interface CitySaveData {
  version: string;
  cityTitle: string;
  timestamp: number;
  environment: {
    timeOfDay: number;
    dayOfYear: number;
    weather: WeatherType;
  };
  roads: {
    nodes: SerializedRoadNode[];
    edges: SerializedRoadEdge[];
  };
  buildings: SerializedBuilding[];
  customBuildings?: SerializedCustomBuilding[];
  lots: SerializedLot[];
  landscape?: SerializedLandscapeItem[];
  mapSize?: number;
  gameMode?: GameMode;
  terrain?: SerializedTerrainData;
  rivers?: SerializedRiverSegment[];
  manualBrtStops?: SerializedManualTransitStop[];
  rail?: SerializedRailNetwork;
  displaySettings?: SerializedDisplaySettings;
}

export interface ValidationResult {
  valid: boolean;
  errors: string[];
}

export interface DeserializationResult {
  success: boolean;
  error?: string;
}

export interface ArscityPortableBundle {
  format: 'arscity-bundle';
  bundleVersion: '8.0.0';
  exportedAt: string;
  abiVersion: number;
  city: CitySaveData;
  cinematicKeyframes: SerializedCinematicKeyframe[];
  blenderManifest: BlenderAssetManifest;
  utilities?: {
    drainageCapacityTier: 1 | 2 | 3;
    rooftopSolarEnabled: boolean;
  };
}

export interface BundleImportResult {
  success: boolean;
  restoredKeyframes: number;
  manifestSlotCount: number;
  error?: string;
}

export class CitySerializer {
  public static readonly CURRENT_VERSION = '2.1.0';

  /**
   * Migrate old versions sequentially up to CURRENT_VERSION
   */
  public static migrateCityData(data: any): CitySaveData {
    if (!data || typeof data !== 'object') {
      throw new Error('Data kota tidak berbentuk objek JSON yang sah.');
    }

    const version = data.version || '1.0.0';

    // Clone data for migration
    const migrated: CitySaveData = {
      version: CitySerializer.CURRENT_VERSION,
      cityTitle: typeof data.cityTitle === 'string' ? data.cityTitle : 'Kota Tropis Mandiri',
      timestamp: typeof data.timestamp === 'number' ? data.timestamp : Date.now(),
      environment: {
        timeOfDay: data.environment?.timeOfDay ?? 11.5,
        dayOfYear: data.environment?.dayOfYear ?? 172,
        weather: data.environment?.weather ?? 'sunny',
      },
      roads: {
        nodes: Array.isArray(data.roads?.nodes) ? data.roads.nodes : [],
        edges: Array.isArray(data.roads?.edges) ? data.roads.edges : [],
      },
      buildings: Array.isArray(data.buildings) ? data.buildings : [],
      customBuildings: Array.isArray(data.customBuildings) ? data.customBuildings : [],
      lots: Array.isArray(data.lots) ? data.lots : [],
      landscape: Array.isArray(data.landscape) ? data.landscape : [],
      mapSize: typeof data.mapSize === 'number' ? data.mapSize : data.terrain?.size,
      gameMode: data.gameMode === 'sandbox' || data.gameMode === 'simulation' ? data.gameMode : 'simulation',
      terrain: data.terrain,
      rivers: Array.isArray(data.rivers) ? data.rivers : undefined,
      manualBrtStops: Array.isArray(data.manualBrtStops) ? data.manualBrtStops : undefined,
      rail: data.rail && typeof data.rail === 'object' ? data.rail : undefined,
      displaySettings: data.displaySettings || {},
    };

    // v1.0.0 -> v2.0.0: Ensure custom buildings, lots GSB, and landscape arrays exist
    if (version === '1.0.0') {
      migrated.customBuildings = migrated.customBuildings || [];
      migrated.landscape = migrated.landscape || [];
      migrated.lots.forEach((lot) => {
        if (lot.gsbDistanceM === undefined) {
          lot.gsbDistanceM = 3.5;
        }
      });
    }

    // v2.0.0 -> v2.1.0 (T4.1): Migrate legacy furniture without slot to 'floor'
    if (version === '1.0.0' || version === '2.0.0') {
      migrated.buildings.forEach((bld: any) => {
        if (Array.isArray(bld.placedFurniture)) {
          bld.placedFurniture = bld.placedFurniture.map((fur: any) => ({
            ...fur,
            slot: fur.slot || 'floor',
            parentId: fur.parentId || undefined
          }));
        }
      });
    }

    return migrated;
  }

  /**
   * Validate entire city data structure before any modifications to the scene
   */
  public static validateCityData(rawData: unknown): ValidationResult {
    const errors: string[] = [];

    if (!rawData || typeof rawData !== 'object') {
      return { valid: false, errors: ['Format data bukan objek JSON yang valid.'] };
    }

    const data = rawData as any;

    if (!data.roads || typeof data.roads !== 'object') {
      errors.push('Struktur data jalan (roads) tidak ditemukan.');
    } else {
      if (!Array.isArray(data.roads.nodes)) {
        errors.push('Data nodes jalan harus berupa array.');
      }
      if (!Array.isArray(data.roads.edges)) {
        errors.push('Data edges jalan harus berupa array.');
      }
    }

    if (!Array.isArray(data.buildings)) {
      errors.push('Data bangunan prefab (buildings) harus berupa array.');
    }

    if (!Array.isArray(data.lots)) {
      errors.push('Data kavling (lots) harus berupa array.');
    }

    // Check node IDs and edge references
    if (Array.isArray(data.roads?.nodes) && Array.isArray(data.roads?.edges)) {
      const nodeIds = new Set<string>();
      data.roads.nodes.forEach((n: any, idx: number) => {
        if (!n.id || typeof n.id !== 'string') {
          errors.push(`Node #${idx} tidak memiliki id string yang valid.`);
        } else {
          nodeIds.add(n.id);
        }
        if (typeof n.x !== 'number' || typeof n.y !== 'number' || typeof n.z !== 'number' || !isFinite(n.x)) {
          errors.push(`Node [${n.id || idx}] memiliki koordinat yang tidak valid.`);
        }
      });

      data.roads.edges.forEach((e: any, idx: number) => {
        if (!e.id) errors.push(`Edge #${idx} tidak memiliki id.`);
        if (!nodeIds.has(e.startNodeId)) {
          errors.push(`Edge [${e.id}] merujuk startNodeId [${e.startNodeId}] yang tidak terdaftar.`);
        }
        if (!nodeIds.has(e.endNodeId)) {
          errors.push(`Edge [${e.id}] merujuk endNodeId [${e.endNodeId}] yang tidak terdaftar.`);
        }
      });
    }

    // Check buildings
    if (Array.isArray(data.buildings)) {
      data.buildings.forEach((b: any, idx: number) => {
        if (!b.id) errors.push(`Bangunan #${idx} tidak memiliki id.`);
        if (!Array.isArray(b.position) || b.position.length !== 3 || !b.position.every(isFinite)) {
          errors.push(`Bangunan [${b.id || idx}] memiliki posisi tidak valid.`);
        }
        if (typeof b.width !== 'number' || b.width <= 0 || typeof b.length !== 'number' || b.length <= 0) {
          errors.push(`Bangunan [${b.id || idx}] memiliki dimensi tidak valid.`);
        }
      });
    }

    // Check lots
    if (Array.isArray(data.lots)) {
      data.lots.forEach((l: any, idx: number) => {
        if (!l.id) errors.push(`Kavling #${idx} tidak memiliki id.`);
        if (!Array.isArray(l.position) || l.position.length !== 3 || !l.position.every(isFinite)) {
          errors.push(`Kavling [${l.id || idx}] memiliki posisi tidak valid.`);
        }
      });
    }

    return {
      valid: errors.length === 0,
      errors,
    };
  }

  /**
   * Serialize current engine state into a validated CitySaveData object
   */
  public static serialize(engine: Engine, cityTitle: string = 'Kota Tropis Mandiri'): CitySaveData {
    // 1. Roads
    const nodes: SerializedRoadNode[] = [];
    engine.roadManager.graph.nodes.forEach((node: RoadNode) => {
      nodes.push({
        id: node.id,
        x: node.position.x,
        y: node.position.y,
        z: node.position.z,
        connectedEdgeIds: [...node.connectedEdgeIds],
        ...(typeof node.elevationOffset === 'number' && node.elevationOffset !== 0
          ? { elevationOffset: node.elevationOffset }
          : {}),
        ...(node.isRoundabout ? { isRoundabout: true } : {}),
        ...(typeof node.roundaboutRadius === 'number' ? { roundaboutRadius: node.roundaboutRadius } : {}),
      });
    });

    const edges: SerializedRoadEdge[] = [];
    engine.roadManager.graph.edges.forEach((edge: RoadEdge) => {
      const startNode = engine.roadManager.graph.nodes.get(edge.startNodeId);
      const endNode = engine.roadManager.graph.nodes.get(edge.endNodeId);
      const startElev = edge.startElevationOffset ?? startNode?.elevationOffset ?? edge.elevationOffset ?? 0;
      const endElev = edge.endElevationOffset ?? endNode?.elevationOffset ?? edge.elevationOffset ?? 0;
      const maxElev = edge.elevationOffset ?? Math.max(startElev, endElev);
      const hasElevation = maxElev > 0 || startElev > 0 || endElev > 0 || Boolean(edge.isFlyover) || Boolean(edge.isRamp);
      edges.push({
        id: edge.id,
        startNodeId: edge.startNodeId,
        endNodeId: edge.endNodeId,
        type: edge.type,
        controlPoints: edge.controlPoints.map((cp) => [cp.x, cp.y, cp.z]),
        length: edge.length,
        ...(hasElevation
          ? {
              elevationOffset: maxElev,
              startElevationOffset: startElev,
              endElevationOffset: endElev,
              isFlyover: edge.isFlyover ?? maxElev >= 3.0,
              isRamp: edge.isRamp ?? Math.abs(startElev - endElev) > 0.5,
            }
          : {}),
        customProfile: edge.customProfile
          ? {
              hasTrees: edge.customProfile.hasTrees,
              hasStreetLights: edge.customProfile.hasStreetLights,
            }
          : undefined,
      });
    });

    // 2. Prefab Buildings
    const buildings: SerializedBuilding[] = [];
    engine.buildingManager.buildings.forEach((building: BuildingInstance) => {
      buildings.push({
        id: building.id,
        presetKey: building.presetKey,
        name: building.name,
        category: building.category,
        position: [building.position.x, building.position.y, building.position.z],
        rotationY: building.rotationY,
        width: building.width,
        length: building.length,
        floorCount: building.floorCount,
        floorHeight: building.floorHeight,
        roofType: building.roofType,
        roofOverhang: building.roofOverhang,
        wallMaterial: building.wallMaterial,
        wallColor: building.wallColor,
        roofMaterial: building.roofMaterial,
        lotId: building.lotId,
        isCustom: building.isCustom,
        footprintPolygon: building.footprintPolygon?.map((p) => [p.x, p.y]),
        floors: building.floors?.map((fl) => ({
          floorIndex: fl.floorIndex,
          height: fl.height,
          footprint: fl.footprint.map((p) => [p.x, p.y]),
          walls: fl.walls,
        })),
        customRoof: building.customRoof as any,
        archetype: building.archetype,
        hasSolarPV: building.hasSolarPV,
        customColor: building.customColor,
        wallTexture: building.wallTexture,
        architecturalStyle: building.architecturalStyle,
        massingShape: building.massingShape,
        windowStyle: building.windowStyle,
        hasBalcony: building.hasBalcony,
        hasSunLouvers: building.hasSunLouvers,
        hasVerticalGarden: building.hasVerticalGarden,
        hasFrontArcade: building.hasFrontArcade,
        useBasePlinthMaterial: building.useBasePlinthMaterial,
        baseMaterial: building.baseMaterial,
        mullionColor: building.mullionColor,
        hasSkylight: building.hasSkylight,
        placedFurniture: building.userData?.placedFurniture || [],
        floorMaterial: building.userData?.floorMaterial,
        paintedWallSurfaces: building.userData?.paintedWallSurfaces
          ? { ...building.userData.paintedWallSurfaces }
          : undefined,
        paintedWallMaterials: building.userData?.paintedWallMaterials
          ? { ...building.userData.paintedWallMaterials }
          : undefined,
        apronDepth: building.apronDepth,
        foundationSkirtDepth: building.foundationSkirtDepth,
        parkingPolicy: building.userData?.parkingPolicy,
        userData: building.userData
          ? {
              ...building.userData,
              ...(building.userData.paintedWallSurfaces
                ? { paintedWallSurfaces: { ...building.userData.paintedWallSurfaces } }
                : {}),
              ...(building.userData.paintedWallMaterials
                ? { paintedWallMaterials: { ...building.userData.paintedWallMaterials } }
                : {}),
            }
          : undefined,
      });
    });

    const customBuildings: SerializedCustomBuilding[] = [];

    // 4. Landscapes
    const landscape: SerializedLandscapeItem[] = [];
    if (engine.landscapeManager?.items) {
      engine.landscapeManager.items.forEach((item) => {
        landscape.push({
          id: item.id,
          type: item.type as any,
          position: [item.position.x, item.position.y, item.position.z],
          scale: item.width,
          width: item.width,
          length: item.length,
          radius: item.radius,
          rotationY: item.rotationY,
        });
      });
    }

    // 5. Lots
    const lots: SerializedLot[] = [];
    engine.lotManager.lots.forEach((lot: LotParcel) => {
      lots.push({
        id: lot.id,
        name: lot.name,
        zone: lot.zone,
        position: [lot.position.x, lot.position.y, lot.position.z],
        width: lot.width,
        length: lot.length,
        areaM2: lot.areaM2,
        gsbDistanceM: lot.metrics?.gsbDistanceM ?? 3.5,
        rotationY: lot.rotationY,
        frontEdgeIndex: lot.frontEdgeIndex,
        polygon: lot.polygon ? lot.polygon.map((p) => [p.x, p.y]) : undefined,
        userData: lot.userData ? { ...lot.userData } : undefined,
      });
    });

    return {
      version: CitySerializer.CURRENT_VERSION,
      cityTitle,
      timestamp: Date.now(),
      environment: {
        timeOfDay: engine.lightingSystem.currentHour,
        dayOfYear: engine.lightingSystem.currentDayOfYear,
        weather: engine.weatherSystem.currentWeather,
      },
      roads: { nodes, edges },
      buildings,
      customBuildings,
      lots,
      landscape,
      mapSize: engine.terrain?.size || 400,
      gameMode: (engine as any).gameMode === 'sandbox' ? 'sandbox' : 'simulation',
      terrain: CitySerializer.serializeTerrain(engine.terrain),
      rivers: CitySerializer.serializeRivers(engine.riverManager),
      manualBrtStops: engine.transitWalkabilitySystem?.serializeManualStops?.() ?? [],
      rail: (engine as any).railTransitSystem?.serialize?.(),
      displaySettings: {},
    };
  }

  private static serializeTerrain(terrain?: Engine['terrain']): SerializedTerrainData | undefined {
    const pos = terrain?.mesh?.geometry?.attributes?.position;
    if (!terrain || !pos || !pos.count) return undefined;

    const indices: number[] = [];
    const nonZeroHeights: number[] = [];
    const allHeights: number[] = new Array(pos.count);

    for (let i = 0; i < pos.count; i++) {
      const rawY =
        typeof (terrain as any).getDesignVertexHeight === 'function'
          ? (terrain as any).getDesignVertexHeight(i)
          : pos.getY(i);
      const rounded = Math.round(rawY * 1000) / 1000;
      allHeights[i] = rounded;
      if (Math.abs(rounded) > 0.001) {
        indices.push(i);
        nonZeroHeights.push(rounded);
      }
    }

    const serializedLakes: SerializedLakeBasin[] | undefined =
      Array.isArray(terrain.lakeBasins) && terrain.lakeBasins.length > 0
        ? terrain.lakeBasins.map((l) => ({
            x: Math.round(l.x * 1000) / 1000,
            z: Math.round(l.z * 1000) / 1000,
            radius: Math.round(l.radius * 1000) / 1000,
            waterLevelY: Math.round(l.waterLevelY * 1000) / 1000,
          }))
        : undefined;

    if (indices.length === 0) {
      if (terrain.size !== 400 || serializedLakes) {
        return {
          size: terrain.size,
          segments: terrain.segments,
          geographicPreset: terrain.activeGeographicPreset,
          ...(serializedLakes ? { lakeBasins: serializedLakes } : {}),
          indices: [],
          heights: [],
        };
      }
      return undefined;
    }
    if (indices.length <= pos.count * 0.35) {
      return {
        size: terrain.size,
        segments: terrain.segments,
        geographicPreset: terrain.activeGeographicPreset,
        ...(serializedLakes ? { lakeBasins: serializedLakes } : {}),
        indices,
        heights: nonZeroHeights,
      };
    }

    return {
      size: terrain.size,
      segments: terrain.segments,
      geographicPreset: terrain.activeGeographicPreset,
      ...(serializedLakes ? { lakeBasins: serializedLakes } : {}),
      heights: allHeights,
    };
  }

  private static serializeRivers(riverManager?: Engine['riverManager']): SerializedRiverSegment[] | undefined {
    if (!riverManager || !riverManager.segments || riverManager.segments.size === 0) {
      return undefined;
    }

    return Array.from(riverManager.segments.values()).map((seg) => ({
      id: seg.id,
      startNodeId: seg.startNodeId,
      endNodeId: seg.endNodeId,
      type: seg.type,
      controlPoints: seg.controlPoints.map((pt) => [
        Math.round(pt.x * 1000) / 1000,
        Math.round(pt.y * 1000) / 1000,
        Math.round(pt.z * 1000) / 1000,
      ]),
      length: Math.round(seg.length * 1000) / 1000,
    }));
  }

  public static serializeCity(engine: Engine, cityTitle: string = 'Kota Tropis Mandiri'): CitySaveData {
    return this.serialize(engine, cityTitle);
  }

  /**
   * Auto-heals legacy corrupted terrain saves where -0.36m roadbed grading trenches
   * were baked into terrain.heights on dry land, causing false river-bridge detection and flooded road gaps.
   * Real river channels (near saved rivers, inside lakeBasins, or deep valleys < -0.45m) are preserved untouched.
   */
  private static healLegacyRecessedRoadbeds(
    terrain: Engine['terrain'],
    roadEdges: SerializedRoadEdge[],
    rivers?: SerializedRiverSegment[],
    lakeBasins?: SerializedLakeBasin[]
  ): number {
    const pos = terrain?.mesh?.geometry?.attributes?.position;
    if (!terrain || !pos || roadEdges.length === 0) return 0;

    const riverSegs: Array<{ ax: number; az: number; bx: number; bz: number }> = [];
    if (Array.isArray(rivers)) {
      for (const r of rivers) {
        const cps = r.controlPoints;
        if (!Array.isArray(cps) || cps.length < 2) continue;
        for (let i = 0; i < cps.length - 1; i++) {
          riverSegs.push({ ax: cps[i][0], az: cps[i][2], bx: cps[i + 1][0], bz: cps[i + 1][2] });
        }
      }
    }

    const lakes = Array.isArray(lakeBasins) ? lakeBasins : [];
    const distPtSegSq = (px: number, pz: number, ax: number, az: number, bx: number, bz: number): number => {
      const dx = bx - ax;
      const dz = bz - az;
      const l2 = dx * dx + dz * dz;
      const t = l2 > 1e-6 ? THREE.MathUtils.clamp(((px - ax) * dx + (pz - az) * dz) / l2, 0, 1) : 0;
      const cx = ax + dx * t;
      const cz = az + dz * t;
      const rx = px - cx;
      const rz = pz - cz;
      return rx * rx + rz * rz;
    };

    const roadSegs: Array<{
      ax: number;
      az: number;
      bx: number;
      bz: number;
      corridorR: number;
      nx: number;
      nz: number;
    }> = [];
    for (const e of roadEdges) {
      const cps = e.controlPoints;
      if (!Array.isArray(cps) || cps.length < 2) continue;
      const baseHalf =
        e.type === 'arterial'
          ? 18.5
          : e.type === 'collector'
            ? 10.5
            : e.type === 'alley'
              ? 2.75
              : 6.0;
      const corridorR = baseHalf + 6.5;
      for (let i = 0; i < cps.length - 1; i++) {
        const ax = cps[i][0];
        const az = cps[i][2];
        const bx = cps[i + 1][0];
        const bz = cps[i + 1][2];
        const len = Math.hypot(bx - ax, bz - az) || 1;
        roadSegs.push({ ax, az, bx, bz, corridorR, nx: -(bz - az) / len, nz: (bx - ax) / len });
      }
    }

    const core = terrain.wasmCore ?? WasmCoreBridge.getShared();
    const expectedVerts = (terrain.segments + 1) * (terrain.segments + 1);
    if (
      core &&
      typeof core.exports.terrain_heal_legacy_roadbeds === 'function' &&
      terrain.segments <= core.maxTerrainSegments &&
      pos.count === expectedVerts &&
      roadSegs.length > 0 &&
      roadSegs.length <= 4096 &&
      riverSegs.length <= 2048 &&
      lakes.length <= 64
    ) {
      const ex = core.exports;
      ex.terrain_configure(terrain.size, terrain.segments);
      const heightsView = core.f32View(ex.terrain_heights_ptr(), pos.count);
      const posArr = pos.array;
      if (posArr instanceof Float32Array && pos.itemSize === 3 && !(pos as any).isInterleavedBufferAttribute) {
        for (let i = 0; i < pos.count; i++) {
          heightsView[i] = posArr[i * 3 + 1];
        }
      } else {
        for (let i = 0; i < pos.count; i++) {
          heightsView[i] = pos.getY(i);
        }
      }

      ex.terrain_heal_reset();
      let uploadOk = true;
      for (let i = 0; i < roadSegs.length; i++) {
        const seg = roadSegs[i];
        if (ex.terrain_heal_add_road_seg(seg.ax, seg.az, seg.bx, seg.bz, seg.corridorR) < 0) {
          uploadOk = false;
          break;
        }
      }
      if (uploadOk) {
        for (let i = 0; i < riverSegs.length; i++) {
          const rs = riverSegs[i];
          if (ex.terrain_heal_add_river_seg(rs.ax, rs.az, rs.bx, rs.bz) < 0) {
            uploadOk = false;
            break;
          }
        }
      }
      if (uploadOk) {
        for (let i = 0; i < lakes.length; i++) {
          const lk = lakes[i];
          if (ex.terrain_heal_add_lake(lk.x, lk.z, lk.radius) < 0) {
            uploadOk = false;
            break;
          }
        }
      }

      if (uploadOk) {
        const healedCount = ex.terrain_heal_legacy_roadbeds();
        if (healedCount > 0) {
          const healedHeights = core.f32View(ex.terrain_heights_ptr(), pos.count);
          if (posArr instanceof Float32Array && pos.itemSize === 3 && !(pos as any).isInterleavedBufferAttribute) {
            for (let i = 0; i < pos.count; i++) {
              posArr[i * 3 + 1] = healedHeights[i];
            }
          } else {
            for (let i = 0; i < pos.count; i++) {
              pos.setY(i, healedHeights[i]);
            }
          }
          pos.needsUpdate = true;

          const geom = terrain.mesh.geometry;
          const normalsOut = core.f32View(ex.terrain_normals_ptr(), pos.count * 3);
          let normalAttr = geom.attributes.normal as THREE.BufferAttribute | undefined;
          if (!normalAttr || normalAttr.count !== pos.count || !(normalAttr.array instanceof Float32Array)) {
            normalAttr = new THREE.BufferAttribute(new Float32Array(pos.count * 3), 3);
            geom.setAttribute('normal', normalAttr);
          }
          (normalAttr.array as Float32Array).set(normalsOut);
          normalAttr.needsUpdate = true;
          terrain.updateTerrainBiomeColors?.();
        }
        return healedCount;
      }
    }

    const isInsideAnyRoadCorridor = (sx: number, sz: number): boolean => {
      for (const seg of roadSegs) {
        const r = seg.corridorR + 2.0;
        if (distPtSegSq(sx, sz, seg.ax, seg.az, seg.bx, seg.bz) <= r * r) {
          return true;
        }
      }
      return false;
    };

    const dirs: Array<[number, number]> = [
      [1, 0],
      [-1, 0],
      [0, 1],
      [0, -1],
      [0.707, 0.707],
      [-0.707, 0.707],
      [0.707, -0.707],
      [-0.707, -0.707],
    ];

    const healedUpdates: Array<[number, number]> = [];
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y < -0.44 || y > -0.18) continue;

      const vx = pos.getX(i);
      const vz = pos.getZ(i);

      let nearRiverOrLake = false;
      for (const lk of lakes) {
        if (Math.hypot(vx - lk.x, vz - lk.z) <= lk.radius + 6.0) {
          nearRiverOrLake = true;
          break;
        }
      }
      if (!nearRiverOrLake) {
        for (const rs of riverSegs) {
          if (distPtSegSq(vx, vz, rs.ax, rs.az, rs.bx, rs.bz) <= 15.0 * 15.0) {
            nearRiverOrLake = true;
            break;
          }
        }
      }
      if (nearRiverOrLake) continue;

      let matchedSeg: (typeof roadSegs)[number] | null = null;
      for (const seg of roadSegs) {
        if (distPtSegSq(vx, vz, seg.ax, seg.az, seg.bx, seg.bz) <= seg.corridorR * seg.corridorR) {
          matchedSeg = seg;
          break;
        }
      }
      if (!matchedSeg) continue;

      // Verify nearby off-corridor ground around vertex is dry land (>= -0.05m)
      let drySum = 0;
      let dryCount = 0;
      let hasWetBank = false;
      const probeRadii = [matchedSeg.corridorR + 4.0, matchedSeg.corridorR + 14.0];
      for (const probeR of probeRadii) {
        for (const [dx, dz] of dirs) {
          const sx = vx + dx * probeR;
          const sz = vz + dz * probeR;
          if (isInsideAnyRoadCorridor(sx, sz)) continue;
          const sy = terrain.getHeightAt(sx, sz);
          if (sy < -0.50) {
            hasWetBank = true;
            break;
          }
          if (sy >= -0.05) {
            drySum += sy;
            dryCount++;
          }
        }
        if (hasWetBank || dryCount >= 2) break;
      }
      if (!hasWetBank && dryCount >= 2) {
        healedUpdates.push([i, Math.max(0, drySum / dryCount)]);
      }
    }

    if (healedUpdates.length > 0) {
      for (const [idx, newY] of healedUpdates) {
        pos.setY(idx, newY);
      }
      pos.needsUpdate = true;
      terrain.mesh.geometry.computeVertexNormals();
      terrain.updateTerrainBiomeColors?.();
    }
    return healedUpdates.length;
  }

  public static deserializeCity(engine: Engine, rawData: unknown): DeserializationResult {
    return this.deserialize(engine, rawData);
  }

  /**
   * Atomic Deserialization: Validates and prepares entire new state BEFORE
   * touching or clearing existing scene objects.
   */
  public static deserialize(engine: Engine, rawData: unknown): DeserializationResult {
    // Step 1: Pre-validation
    const valResult = this.validateCityData(rawData);
    if (!valResult.valid) {
      const errText = `Validasi data kota gagal: ${valResult.errors.slice(0, 3).join('; ')}`;
      console.error('[CitySerializer] Validation failed:', valResult.errors);
      return { success: false, error: errText };
    }

    // Step 2: Migration
    let data: CitySaveData;
    try {
      data = this.migrateCityData(rawData);
    } catch (err: any) {
      return { success: false, error: `Gagal migrasi format kota: ${err?.message || 'Error tidak diketahui'}` };
    }

    // Step 3: Atomic reconstruction
    try {
      // Clear current scene objects only after validation succeeds
      // 1. Remove all buildings
      const buildingIds = Array.from(engine.buildingManager.buildings.keys());
      buildingIds.forEach((id) => engine.buildingManager.removeBuilding(id));

      // All buildings (including custom) are managed cleanly by buildingManager

      // 2. Remove all lots
      const lotIds = Array.from(engine.lotManager.lots.keys());
      lotIds.forEach((id) => engine.lotManager.removeLot(id));

      // 2b. Remove all landscape items
      if (engine.landscapeManager) {
        const landIds = Array.from(engine.landscapeManager.items.keys());
        landIds.forEach((id) => engine.landscapeManager.removeItem(id));
      }

      // 2.5 Restore saved mapSize, terrain contours and rivers before roads/buildings
      const targetMapSize = data.mapSize ?? data.terrain?.size;
      if (engine.terrain && typeof targetMapSize === 'number' && targetMapSize >= 200 && targetMapSize !== engine.terrain.size) {
        if (typeof data.terrain?.segments === 'number' && data.terrain.segments > 0) {
          engine.terrain.segments = data.terrain.segments;
        }
        engine.terrain.resize(targetMapSize);
        engine.gridSystem?.resize?.(targetMapSize);
        engine.cameraController?.setWorldBounds?.(targetMapSize);
      }
      if (engine.terrain && data.terrain?.geographicPreset) {
        engine.terrain.activeGeographicPreset = data.terrain.geographicPreset as any;
      }

      let hasRestoredTerrain = false;
      if (engine.terrain && data.terrain && Array.isArray(data.terrain.heights) && data.terrain.heights.length > 0) {
        const posCount = engine.terrain.mesh?.geometry?.attributes?.position?.count || 0;
        if (
          Array.isArray(data.terrain.indices) &&
          data.terrain.indices.length === data.terrain.heights.length
        ) {
          engine.terrain.resetFlat();
          engine.terrain.restoreElevations(data.terrain.indices, data.terrain.heights);
          hasRestoredTerrain = true;
        } else if (posCount > 0 && data.terrain.heights.length === posCount) {
          engine.terrain.resetFlat();
          const allIndices = data.terrain.heights.map((_, i) => i);
          engine.terrain.restoreElevations(allIndices, data.terrain.heights);
          hasRestoredTerrain = true;
        }
      }

      if (engine.terrain && Array.isArray(data.terrain?.lakeBasins) && data.terrain.lakeBasins.length > 0) {
        engine.terrain.clearLakeBasins?.();
        for (const lake of data.terrain.lakeBasins) {
          if (
            typeof lake.x === 'number' &&
            typeof lake.z === 'number' &&
            typeof lake.radius === 'number' &&
            typeof lake.waterLevelY === 'number'
          ) {
            engine.terrain.addOrUpdateLakeWaterMesh?.(lake.x, lake.z, lake.radius, lake.waterLevelY);
          }
        }
        engine.terrain.updateTerrainBiomeColors?.();
      }

      if (engine.riverManager) {
        if (Array.isArray(data.rivers) && data.rivers.length > 0) {
          engine.riverManager.restoreRiverSegments(data.rivers, !hasRestoredTerrain);
        } else if (hasRestoredTerrain) {
          engine.riverManager.clearAll();
        }
      }

      // 3. Remove all roads
      const roadIds = Array.from(engine.roadManager.graph.edges.keys());
      roadIds.forEach((id) => engine.roadManager.removeRoad(id));
      engine.roadManager.graph.nodes.clear();
      engine.roadManager.graph.edges.clear();

      // Reconstruct Roads
      const explicitNodeElevIds = new Set<string>();
      data.roads.nodes.forEach((n) => {
        const hasExplicitElev = typeof n.elevationOffset === 'number' && Number.isFinite(n.elevationOffset);
        const nodeElev = hasExplicitElev ? n.elevationOffset! : 0;
        if (hasExplicitElev && nodeElev !== 0) {
          explicitNodeElevIds.add(n.id);
        }
        engine.roadManager.graph.nodes.set(n.id, {
          id: n.id,
          position: new THREE.Vector3(n.x, n.y, n.z),
          connectedEdgeIds: [...n.connectedEdgeIds],
          elevationOffset: nodeElev,
          ...(n.isRoundabout ? { isRoundabout: true } : {}),
          ...(typeof n.roundaboutRadius === 'number' ? { roundaboutRadius: n.roundaboutRadius } : {}),
        });
      });

      data.roads.edges.forEach((e) => {
        let cps = e.controlPoints.map((cp) => new THREE.Vector3(cp[0], cp[1], cp[2]));
        if (cps.length === 2) {
          const cp1 = new THREE.Vector3().lerpVectors(cps[0], cps[1], 0.33);
          const cp2 = new THREE.Vector3().lerpVectors(cps[0], cps[1], 0.67);
          cps = [cps[0], cp1, cp2, cps[1]];
        }
        const sNode = engine.roadManager.graph.nodes.get(e.startNodeId);
        const eNode = engine.roadManager.graph.nodes.get(e.endNodeId);
        const hasEdgeElev = typeof e.elevationOffset === 'number' && Number.isFinite(e.elevationOffset);
        const fallbackMaxElev = Math.max(sNode?.elevationOffset ?? 0, eNode?.elevationOffset ?? 0);
        const edgeElev = hasEdgeElev ? e.elevationOffset! : fallbackMaxElev;
        const startElev =
          typeof e.startElevationOffset === 'number' && Number.isFinite(e.startElevationOffset)
            ? e.startElevationOffset
            : explicitNodeElevIds.has(e.startNodeId)
              ? (sNode?.elevationOffset ?? 0)
              : edgeElev;
        const endElev =
          typeof e.endElevationOffset === 'number' && Number.isFinite(e.endElevationOffset)
            ? e.endElevationOffset
            : explicitNodeElevIds.has(e.endNodeId)
              ? (eNode?.elevationOffset ?? 0)
              : edgeElev;
        const resolvedMaxElev = hasEdgeElev ? edgeElev : Math.max(startElev, endElev);

        const edge: RoadEdge = {
          id: e.id,
          startNodeId: e.startNodeId,
          endNodeId: e.endNodeId,
          type: e.type,
          controlPoints: cps,
          length: e.length,
          customProfile: e.customProfile,
          elevationOffset: resolvedMaxElev,
          startElevationOffset: startElev,
          endElevationOffset: endElev,
          isFlyover: typeof e.isFlyover === 'boolean' ? e.isFlyover : resolvedMaxElev >= 3.0,
          isRamp: typeof e.isRamp === 'boolean' ? e.isRamp : Math.abs(startElev - endElev) > 0.5,
        };
        engine.roadManager.graph.edges.set(e.id, edge);
      });

      let healedLegacyRoadbeds = false;
      if (hasRestoredTerrain && engine.terrain?.mesh?.geometry?.attributes?.position && data.roads.edges.length > 0) {
        const healedCount = CitySerializer.healLegacyRecessedRoadbeds(
          engine.terrain,
          data.roads.edges,
          data.rivers,
          data.terrain?.lakeBasins
        );
        healedLegacyRoadbeds = healedCount > 0;
      }

      if (typeof engine.roadManager.gradeTerrainForAllRoads === 'function') {
        if (!hasRestoredTerrain || healedLegacyRoadbeds) engine.roadManager.gradeTerrainForAllRoads();
      }

      data.roads.edges.forEach((e) => {
        engine.roadManager.rebuildEdgeMesh(e.id);
      });

      data.roads.nodes.forEach((n) => {
        engine.roadManager.rebuildNodeIntersections(n.id);
      });

      // Reconstruct Active Urban Rail (Surface KRL 0m, Elevated LRT +7m, Stations, Level Crossings & Trains)
      if ((engine as any).railTransitSystem) {
        if (data.rail) {
          (engine as any).railTransitSystem.deserialize(data.rail, engine.roadManager);
        } else {
          (engine as any).railTransitSystem.clearAll();
        }
      }

      // Reconstruct Lots
      data.lots.forEach((l) => {
        const parcel: LotParcel = {
          id: l.id,
          name: l.name,
          zone: l.zone,
          position: new THREE.Vector3(l.position[0], l.position[1], l.position[2]),
          rotationY: l.rotationY,
          frontEdgeIndex: l.frontEdgeIndex,
          width: l.width,
          length: l.length,
          areaM2: l.areaM2,
          polygon: l.polygon ? l.polygon.map((pt) => ({ x: pt[0], y: pt[1] })) : undefined,
          containedBuildingIds: [],
          metrics: {
            groundFootprintM2: 0,
            totalFloorAreaM2: 0,
            greenAreaM2: 0,
            pavedAreaM2: l.areaM2,
            kdbPercent: 0,
            klbRatio: 0,
            kdhPercent: 0,
            gsbFrontActualM: l.gsbDistanceM ?? 3.5,
            gsbSideActualM: 3.0,
            gsbRearActualM: 3.0,
            gsbDistanceM: l.gsbDistanceM ?? 3.5,
            maxFloors: 0,
          },
          violations: [],
          userData: l.userData ? { ...l.userData } : undefined,
        };
        engine.lotManager.lots.set(l.id, parcel);
        engine.lotManager.rebuildLotMesh(parcel);
      });

      // Reconstruct Buildings (Prefabs & Custom Buildings unified) inside a batch to prevent O(N^2) rebuild cascades
      const canBatchBuildings =
        typeof engine.buildingManager.beginBatch === 'function' &&
        typeof engine.buildingManager.endBatch === 'function';
      if (canBatchBuildings) {
        engine.buildingManager.beginBatch();
      }
      try {
        data.buildings.forEach((b: any) => {
          const instance: BuildingInstance = {
            id: b.id,
            presetKey: b.presetKey,
            name: b.name,
            category: b.category as 'residential' | 'commercial' | 'public',
            position: new THREE.Vector3(b.position[0], b.position[1], b.position[2]),
            rotationY: b.rotationY,
            width: b.width,
            length: b.length,
            floorCount: b.floorCount,
            floorHeight: b.floorHeight,
            roofType: b.roofType as BuildingInstance['roofType'],
            roofOverhang: b.roofOverhang,
            wallMaterial: b.wallMaterial as BuildingInstance['wallMaterial'],
            wallColor: b.wallColor,
            roofMaterial: b.roofMaterial as BuildingInstance['roofMaterial'],
            lotId: b.lotId,
            isCustom: b.isCustom,
            footprintPolygon: b.footprintPolygon?.map((p: any) => new THREE.Vector2(p[0], p[1])),
            floors: b.floors?.map((fl: any) => ({
              floorIndex: fl.floorIndex,
              height: fl.height,
              footprint: fl.footprint.map((p: any) => new THREE.Vector2(p[0], p[1])),
              walls: fl.walls || [],
            })),
            customRoof: b.customRoof,
            archetype: b.archetype,
            hasSolarPV: b.hasSolarPV,
            customColor: b.customColor,
            wallTexture: b.wallTexture,
            architecturalStyle: b.architecturalStyle as any,
            massingShape: b.massingShape,
            windowStyle: b.windowStyle,
            hasBalcony: b.hasBalcony,
            hasSunLouvers: b.hasSunLouvers,
            hasVerticalGarden: b.hasVerticalGarden,
            hasFrontArcade: b.hasFrontArcade,
            useBasePlinthMaterial: b.useBasePlinthMaterial,
            baseMaterial: b.baseMaterial,
            mullionColor: b.mullionColor,
            hasSkylight: b.hasSkylight,
            apronDepth: b.apronDepth,
            foundationSkirtDepth: b.foundationSkirtDepth,
            userData: {
              ...(b.userData || {}),
              ...(b.parkingPolicy ? { parkingPolicy: b.parkingPolicy } : {}),
              ...(b.paintedWallSurfaces ? { paintedWallSurfaces: { ...b.paintedWallSurfaces } } : {}),
              ...(b.paintedWallMaterials ? { paintedWallMaterials: { ...b.paintedWallMaterials } } : {}),
              placedFurniture: (b.placedFurniture || []).map((fur: any) => ({
                ...fur,
                slot: fur.slot || 'floor',
                parentId: fur.parentId || undefined,
              })),
              floorMaterial: b.floorMaterial,
            },
          };
          engine.buildingManager.addBuilding(instance, { skipAnimation: true });
        });

        // Backward-compatibility: Reconstruct Legacy Custom Buildings if present
        if (data.customBuildings && data.customBuildings.length > 0) {
          data.customBuildings.forEach((cb) => {
            if (!engine.buildingManager.buildings.has(cb.id)) {
              const instance: BuildingInstance = {
                id: cb.id,
                presetKey: 'custom',
                name: cb.name,
                category: 'residential',
                position: new THREE.Vector3(cb.position[0], cb.position[1], cb.position[2]),
                rotationY: cb.rotationY,
                width: 10,
                length: 10,
                floorCount: cb.floors.length || 1,
                floorHeight: cb.floors[0]?.height || 3.2,
                roofType: cb.roof?.type as any || 'hip',
                roofOverhang: cb.roof?.overhang || 1.2,
                wallMaterial: cb.wallMaterial as any || 'plaster',
                wallColor: cb.wallColor || '#f8fafc',
                roofMaterial: 'clay_tile',
                isCustom: true,
                footprintPolygon: cb.floors[0]?.footprint?.map((pt) => new THREE.Vector2(pt[0], pt[1])),
                floors: cb.floors.map((fl) => ({
                  floorIndex: fl.floorIndex,
                  height: fl.height,
                  footprint: fl.footprint.map((pt) => new THREE.Vector2(pt[0], pt[1])),
                  walls: fl.walls as any,
                })),
                customRoof: cb.roof as any,
                massingShape: cb.massingShape,
                windowStyle: cb.windowStyle,
                hasBalcony: cb.hasBalcony,
                hasSunLouvers: cb.hasSunLouvers,
                hasVerticalGarden: cb.hasVerticalGarden,
                hasFrontArcade: cb.hasFrontArcade,
                useBasePlinthMaterial: cb.useBasePlinthMaterial,
                baseMaterial: cb.baseMaterial,
                mullionColor: cb.mullionColor,
                hasSkylight: cb.hasSkylight,
              };
              engine.buildingManager.addBuilding(instance, { skipAnimation: true });
            }
          });
        }
      } finally {
        if (canBatchBuildings) {
          engine.buildingManager.endBatch(true);
        }
      }

      // Restore Landscapes
      if (data.landscape && engine.landscapeManager) {
        data.landscape.forEach((item) => {
          const restoredLandItem = {
            id: item.id,
            type: item.type as any,
            position: new THREE.Vector3(item.position[0], item.position[1], item.position[2]),
            width: item.width ?? item.scale,
            length: item.length ?? item.scale,
            radius: item.radius,
            rotationY: item.rotationY,
          };
          engine.landscapeManager.addItem(restoredLandItem, {
            skipAnimation: true,
          });
        });
      }

      // Post-grading elevation & sidewalk sync for all restored landscape props/trees
      if (
        engine.landscapeManager &&
        typeof engine.landscapeManager.resnapAllPropsToTerrain === 'function' &&
        engine.terrain
      ) {
        engine.landscapeManager.resnapAllPropsToTerrain(engine.terrain, engine.roadManager);
      }

      // Restore Environment & Game Mode
      if (data.gameMode === 'sandbox' || data.gameMode === 'simulation') {
        if (typeof (engine as any).setGameMode === 'function') {
          (engine as any).setGameMode(data.gameMode);
        } else {
          (engine as any).gameMode = data.gameMode;
        }
      }
      if (data.environment) {
        engine.setTimeOfDay(data.environment.timeOfDay, data.environment.dayOfYear);
        engine.setWeather(data.environment.weather);
      }

      // Restore manual BRT Halte stops (or clear stale stops from prior city)
      if (Array.isArray(data.manualBrtStops) && data.manualBrtStops.length > 0) {
        engine.transitWalkabilitySystem?.deserializeManualStops?.(
          data.manualBrtStops,
          engine.roadManager,
          engine.buildingManager,
          engine.lotManager,
          engine.terrain
        );
      } else {
        engine.transitWalkabilitySystem?.clearManualStops?.();
      }

      // Evaluate lots & missions
      engine.lotManager.evaluateAllLots();
      // Evaluasi kavling selesai

      return { success: true };
    } catch (err: any) {
      console.error('[CitySerializer] Deserialization error:', err);
      return {
        success: false,
        error: `Terjadi galat saat merekonstruksi objek kota: ${err?.message || 'Error tidak diketahui'}`,
      };
    }
  }

  public static encodeSnapshotBinaryViaWasm(input: {
    mapSize: number;
    geoPreset?: number;
    atmoPreset?: number;
    hourWib?: number;
    terrainSegs?: number;
    nodes?: ReadonlyArray<{ x: number; y: number; z: number }>;
    edges?: ReadonlyArray<{ start: number; end: number; typeCode?: number }>;
    buildings?: ReadonlyArray<{ x: number; y: number; z: number; yaw: number; w: number; d: number; floors: number; hash?: number }>;
    lots?: ReadonlyArray<{ cx: number; cz: number; w: number; d: number; zoneCode?: number }>;
  }): { payload: Uint8Array; checksum: number } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.city_bin_encode !== 'function') {
      return null;
    }
    const ex = inst.exports;
    ex.city_bin_reset();
    const nc = Math.min(1024, input.nodes?.length ?? 0);
    const ec = Math.min(1024, input.edges?.length ?? 0);
    const bc = Math.min(1024, input.buildings?.length ?? 0);
    const lc = Math.min(512, input.lots?.length ?? 0);
    ex.city_bin_set_meta(
      input.mapSize,
      input.geoPreset ?? 0,
      input.atmoPreset ?? 0,
      input.hourWib ?? 12.0,
      input.terrainSegs ?? 64
    );
    ex.city_bin_set_counts(0, nc, ec, bc, lc);

    if (nc > 0 && input.nodes) {
      const nx = inst.f32View(ex.city_bin_node_x_ptr(), nc);
      const ny = inst.f32View(ex.city_bin_node_y_ptr(), nc);
      const nz = inst.f32View(ex.city_bin_node_z_ptr(), nc);
      for (let i = 0; i < nc; i++) {
        nx[i] = input.nodes[i].x;
        ny[i] = input.nodes[i].y;
        nz[i] = input.nodes[i].z;
      }
    }
    if (ec > 0 && input.edges) {
      const es = inst.i32View(ex.city_bin_edge_s_ptr(), ec);
      const ee = inst.i32View(ex.city_bin_edge_e_ptr(), ec);
      const et = inst.i32View(ex.city_bin_edge_t_ptr(), ec);
      for (let i = 0; i < ec; i++) {
        es[i] = input.edges[i].start;
        ee[i] = input.edges[i].end;
        et[i] = input.edges[i].typeCode ?? 0;
      }
    }
    if (bc > 0 && input.buildings) {
      const bx = inst.f32View(ex.city_bin_bld_x_ptr(), bc);
      const by = inst.f32View(ex.city_bin_bld_y_ptr(), bc);
      const bz = inst.f32View(ex.city_bin_bld_z_ptr(), bc);
      const byaw = inst.f32View(ex.city_bin_bld_yaw_ptr(), bc);
      const bw = inst.f32View(ex.city_bin_bld_w_ptr(), bc);
      const bd = inst.f32View(ex.city_bin_bld_d_ptr(), bc);
      const bfl = inst.i32View(ex.city_bin_bld_floors_ptr(), bc);
      const bha = inst.u32View(ex.city_bin_bld_hash_ptr(), bc);
      for (let i = 0; i < bc; i++) {
        const b = input.buildings[i];
        bx[i] = b.x; by[i] = b.y; bz[i] = b.z;
        byaw[i] = b.yaw; bw[i] = b.w; bd[i] = b.d;
        bfl[i] = b.floors; bha[i] = b.hash ?? 0;
      }
    }
    if (lc > 0 && input.lots) {
      const lcx = inst.f32View(ex.city_bin_lot_cx_ptr(), lc);
      const lcz = inst.f32View(ex.city_bin_lot_cz_ptr(), lc);
      const lw = inst.f32View(ex.city_bin_lot_w_ptr(), lc);
      const ld = inst.f32View(ex.city_bin_lot_d_ptr(), lc);
      const lz = inst.i32View(ex.city_bin_lot_zone_ptr(), lc);
      for (let i = 0; i < lc; i++) {
        const l = input.lots[i];
        lcx[i] = l.cx; lcz[i] = l.cz; lw[i] = l.w; ld[i] = l.d; lz[i] = l.zoneCode ?? 0;
      }
    }

    const byteLen = ex.city_bin_encode();
    if (byteLen <= 0) return null;
    return {
      payload: new Uint8Array(inst.u8View(ex.city_bin_data_ptr(), byteLen)),
      checksum: ex.city_bin_checksum(),
    };
  }

  public static decodeSnapshotBinaryViaWasm(payload: Uint8Array): {
    valid: boolean;
    mapSize: number;
    nodeCount: number;
    buildingCount: number;
    checksum: number;
  } | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.city_bin_decode !== 'function') {
      return null;
    }
    const ex = inst.exports;
    if (payload.byteLength <= 0 || payload.byteLength > 262144) {
      return { valid: false, mapSize: 0, nodeCount: 0, buildingCount: 0, checksum: 0 };
    }
    const view = inst.u8View(ex.city_bin_data_ptr(), payload.byteLength);
    view.set(payload);
    const ok = ex.city_bin_decode(payload.byteLength);
    return {
      valid: ok === 1,
      mapSize: ex.city_bin_map_size(),
      nodeCount: ex.city_bin_node_count(),
      buildingCount: ex.city_bin_bld_count(),
      checksum: ex.city_bin_checksum(),
    };
  }

  /**
   * Arscity v8.0 Gate 10: Exports a single portable `.arscity` bundle JSON containing:
   * - Complete city state (`CitySaveData`: terrain, roads, lots, buildings, rivers, manual BRT stops)
   * - Cinematic Director Keyframe timeline (`cinematicKeyframes`)
   * - Blender 3D GLB asset manifest & calibrations (`blenderManifest`)
   * - Subsurface utility upgrade tier & rooftop solar configuration
   */
  public static exportPortableBundle(
    engine: Engine,
    cityTitle?: string
  ): ArscityPortableBundle {
    const city = this.serialize(engine);
    if (cityTitle && cityTitle.trim().length > 0) {
      city.cityTitle = cityTitle.trim();
    }
    const cinematicKeyframes =
      engine.cinematicDroneController?.serializeKeyframes?.() ?? [];

    let blenderManifest: BlenderAssetManifest;
    try {
      const rawManifest = blenderAssetManager.exportUpdatedManifestJson();
      blenderManifest = JSON.parse(rawManifest) as BlenderAssetManifest;
    } catch {
      blenderManifest = { version: '1.0', categories: {} };
    }

    return {
      format: 'arscity-bundle',
      bundleVersion: '8.0.0',
      exportedAt: new Date().toISOString(),
      abiVersion: WasmCoreBridge.EXPECTED_ABI_VERSION,
      city,
      cinematicKeyframes,
      blenderManifest,
      utilities: {
        drainageCapacityTier: engine.subsurfaceUtilityManager?.getDrainageCapacityTier?.() ?? 1,
        rooftopSolarEnabled: engine.subsurfaceUtilityManager?.rooftopSolarEnabled ?? false,
      },
    };
  }

  public static stringifyPortableBundle(engine: Engine, cityTitle?: string): string {
    return JSON.stringify(this.exportPortableBundle(engine, cityTitle), null, 2);
  }

  public static parsePortableBundle(rawJson: string): {
    valid: boolean;
    bundle?: ArscityPortableBundle;
    error?: string;
  } {
    if (!rawJson || typeof rawJson !== 'string') {
      return { valid: false, error: 'Berkas .arscity kosong atau tidak valid.' };
    }
    try {
      const parsed = JSON.parse(rawJson);
      if (!parsed || typeof parsed !== 'object') {
        return { valid: false, error: 'Format JSON .arscity rusak.' };
      }
      if (parsed.format === 'arscity-bundle' && parsed.city) {
        const val = this.validateCityData(parsed.city);
        if (!val.valid) {
          return { valid: false, error: `Data kota dalam bundel tidak valid: ${val.errors.join('; ')}` };
        }
        const bundle: ArscityPortableBundle = {
          format: 'arscity-bundle',
          bundleVersion: parsed.bundleVersion || '8.0.0',
          exportedAt: parsed.exportedAt || new Date().toISOString(),
          abiVersion: typeof parsed.abiVersion === 'number' ? parsed.abiVersion : WasmCoreBridge.EXPECTED_ABI_VERSION,
          city: parsed.city,
          cinematicKeyframes: Array.isArray(parsed.cinematicKeyframes) ? parsed.cinematicKeyframes : [],
          blenderManifest: parsed.blenderManifest && typeof parsed.blenderManifest === 'object'
            ? parsed.blenderManifest
            : { version: '1.0', categories: {} },
          utilities: parsed.utilities,
        };
        return { valid: true, bundle };
      }

      // Backward-compatible import of raw legacy CitySaveData JSON files
      const legacyVal = this.validateCityData(parsed);
      if (legacyVal.valid) {
        return {
          valid: true,
          bundle: {
            format: 'arscity-bundle',
            bundleVersion: '8.0.0',
            exportedAt: new Date().toISOString(),
            abiVersion: WasmCoreBridge.EXPECTED_ABI_VERSION,
            city: parsed as CitySaveData,
            cinematicKeyframes: [],
            blenderManifest: { version: '1.0', categories: {} },
          },
        };
      }
      return { valid: false, error: `Format berkas tidak dikenali: ${legacyVal.errors.join('; ')}` };
    } catch (err: any) {
      return { valid: false, error: `Gagal mengurai JSON .arscity: ${err?.message || 'Sintaks salah'}` };
    }
  }

  public static importPortableBundle(
    engine: Engine,
    rawJsonOrBundle: string | ArscityPortableBundle
  ): BundleImportResult {
    let bundle: ArscityPortableBundle;
    if (typeof rawJsonOrBundle === 'string') {
      const parsed = this.parsePortableBundle(rawJsonOrBundle);
      if (!parsed.valid || !parsed.bundle) {
        return {
          success: false,
          restoredKeyframes: 0,
          manifestSlotCount: 0,
          error: parsed.error || 'Bundel .arscity tidak valid.',
        };
      }
      bundle = parsed.bundle;
    } else {
      bundle = rawJsonOrBundle;
    }

    const res = this.deserialize(engine, bundle.city);
    if (!res.success) {
      return {
        success: false,
        restoredKeyframes: 0,
        manifestSlotCount: 0,
        error: res.error,
      };
    }

    // Restore Cinematic Director Keyframes
    const kfs = Array.isArray(bundle.cinematicKeyframes) ? bundle.cinematicKeyframes : [];
    if (engine.cinematicDroneController && typeof engine.cinematicDroneController.loadKeyframes === 'function') {
      engine.cinematicDroneController.loadKeyframes(kfs);
    }

    // Sync derived urban v8.0 subsystems (BRT, APILL signals, City Events, Marine/Sky, Utilities)
    if (typeof engine.syncUrbanV6Systems === 'function') {
      engine.syncUrbanV6Systems();
    }

    // Restore Subsurface Utility upgrades & Rooftop Solar state after subsystem rebuild
    if (bundle.utilities) {
      if (typeof engine.setDrainageCapacityTier === 'function') {
        engine.setDrainageCapacityTier(bundle.utilities.drainageCapacityTier);
      }
      if (typeof engine.setRooftopSolarEnabled === 'function') {
        engine.setRooftopSolarEnabled(bundle.utilities.rooftopSolarEnabled);
      }
    }

    // Count manifest slots included in bundle
    let manifestSlotCount = 0;
    if (bundle.blenderManifest?.categories) {
      for (const catMap of Object.values(bundle.blenderManifest.categories)) {
        if (catMap && typeof catMap === 'object') {
          manifestSlotCount += Object.keys(catMap).length;
        }
      }
    }

    return {
      success: true,
      restoredKeyframes: kfs.length,
      manifestSlotCount,
    };
  }

  public static downloadPortableBundle(engine: Engine, filename?: string): string {
    const json = this.stringifyPortableBundle(engine);
    if (typeof document !== 'undefined' && typeof Blob !== 'undefined' && typeof URL !== 'undefined') {
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = filename || `proyek_kota_${Date.now()}.arscity`;
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    }
    return json;
  }
}
