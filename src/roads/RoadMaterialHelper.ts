import * as THREE from 'three';
import { RoadType, RoadNode } from './RoadTypes';
import { RoadGraph } from './RoadGraph';
import { MaterialLibrary } from '../materials/MaterialLibrary';

export interface RoadMaterialConfig {
  type: RoadType;
  surfaceMaterialKey: string;
  hasCenterMarking: boolean;
  centerMarkingType: 'dashed' | 'double_solid' | 'none';
  centerMarkingColor: number;
  hasEdgeMarking: boolean;
  edgeMarkingColor: number;
  previewColor: number;
}

export const ROAD_MATERIAL_CONFIGS: Record<RoadType, RoadMaterialConfig> = {
  arterial: {
    type: 'arterial',
    surfaceMaterialKey: 'road_asphalt',
    hasCenterMarking: true,
    centerMarkingType: 'double_solid',
    centerMarkingColor: 0xd97706, // Kuning amber cat jalan matte
    hasEdgeMarking: true,
    edgeMarkingColor: 0xcbd5e1, // Putih keabu-abuan alami cat aspal
    previewColor: 0xffffff,
  },
  collector: {
    type: 'collector',
    surfaceMaterialKey: 'road_asphalt',
    hasCenterMarking: true,
    centerMarkingType: 'dashed',
    centerMarkingColor: 0xd97706, // Kuning amber putus-putus
    hasEdgeMarking: true,
    edgeMarkingColor: 0xcbd5e1,
    previewColor: 0xffffff,
  },
  local: {
    type: 'local',
    surfaceMaterialKey: 'road_asphalt',
    hasCenterMarking: true,
    centerMarkingType: 'dashed',
    centerMarkingColor: 0xcbd5e1, // Putih keabu-abuan putus-putus
    hasEdgeMarking: true,
    edgeMarkingColor: 0xcbd5e1,
    previewColor: 0xffffff,
  },
  alley: {
    type: 'alley',
    surfaceMaterialKey: 'road_alley',
    hasCenterMarking: false,
    centerMarkingType: 'none',
    centerMarkingColor: 0xcbd5e1,
    hasEdgeMarking: true,
    edgeMarkingColor: 0xcbd5e1,
    previewColor: 0x334155,
  },
  cycle: {
    type: 'cycle',
    surfaceMaterialKey: 'cycle_track',
    hasCenterMarking: true,
    centerMarkingType: 'dashed',
    centerMarkingColor: 0xcbd5e1,
    hasEdgeMarking: true,
    edgeMarkingColor: 0xcbd5e1,
    previewColor: 0x166534, // Hijau arsitektural
  },
  pedestrian: {
    type: 'pedestrian',
    surfaceMaterialKey: 'sidewalk_paving',
    hasCenterMarking: false,
    centerMarkingType: 'none',
    centerMarkingColor: 0xcbd5e1,
    hasEdgeMarking: false,
    edgeMarkingColor: 0xcbd5e1,
    previewColor: 0x475569, // Paving ubin beton
  },
};

export class RoadMaterialHelper {
  private static previewMaterialsCache: Map<string, THREE.Material> = new Map();
  private static markingMaterialsCache: Map<number, THREE.MeshStandardMaterial> = new Map();
  private static invalidPreviewMaterial: THREE.MeshBasicMaterial | null = null;

  public static getMarkingMaterial(colorHex: number = 0xdbe0e6): THREE.MeshStandardMaterial {
    if (this.markingMaterialsCache.has(colorHex)) {
      return this.markingMaterialsCache.get(colorHex)!;
    }
    const matLib = MaterialLibrary.getInstance();
    const asphaltRef = matLib.getMaterial('road_asphalt');
    const mat = new THREE.MeshStandardMaterial({
      color: colorHex,
      normalMap: asphaltRef.normalMap,
      normalScale: new THREE.Vector2(0.55, 0.55),
      roughnessMap: asphaltRef.roughnessMap,
      roughness: 0.88,
      metalness: 0.0,
      emissive: new THREE.Color(0x000000),
      emissiveIntensity: 0.0,
      envMap: MaterialLibrary.getGlobalEnvMap(),
      envMapIntensity: 0.25,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });
    mat.userData.isSharedMaterial = true;
    mat.userData.isRoadMarking = true;
    matLib.registerExternalEnvMapMaterial(mat);
    this.markingMaterialsCache.set(colorHex, mat);
    return mat;
  }

  public static getWhiteMarkingMaterial(): THREE.MeshStandardMaterial {
    return this.getMarkingMaterial(0xdbe0e6);
  }

  public static getYellowMarkingMaterial(): THREE.MeshStandardMaterial {
    return this.getMarkingMaterial(0xd99b26);
  }

  public static getConfig(type: RoadType): RoadMaterialConfig {
    return ROAD_MATERIAL_CONFIGS[type] || ROAD_MATERIAL_CONFIGS.local;
  }

  /**
   * Mengambil material permukaan jalan permanen (PBR) sesuai tipe jalannya
   */
  public static getRoadSurfaceMaterial(type: RoadType): THREE.MeshStandardMaterial {
    const config = this.getConfig(type);
    const mat = MaterialLibrary.get(config.surfaceMaterialKey);
    mat.side = THREE.DoubleSide;
    mat.depthWrite = true;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;
    return mat;
  }

  /**
   * Mengambil material untuk persimpangan jalan berdasarkan ruas-ruas yang terhubung
   */
  public static getIntersectionMaterial(node: RoadNode, graph: RoadGraph): THREE.MeshStandardMaterial {
    let hasVehicular = false;
    let hasCycle = false;
    let hasPedestrian = false;
    let hasAlley = false;

    for (const edgeId of node.connectedEdgeIds) {
      const edge = graph.edges.get(edgeId);
      if (!edge) continue;
      if (edge.type === 'pedestrian') hasPedestrian = true;
      else if (edge.type === 'cycle') hasCycle = true;
      else if (edge.type === 'alley') hasAlley = true;
      else hasVehicular = true;
    }

    let materialKey = 'road_asphalt';
    if (!hasVehicular && !hasAlley) {
      if (hasCycle && !hasPedestrian) {
        materialKey = 'cycle_track';
      } else if (hasPedestrian && !hasCycle) {
        materialKey = 'sidewalk_paving';
      }
    } else if (!hasVehicular && hasAlley) {
      materialKey = 'road_alley';
    }

    const mat = MaterialLibrary.get(materialKey);
    mat.side = THREE.DoubleSide;
    mat.depthWrite = true;
    mat.polygonOffset = true;
    mat.polygonOffsetFactor = -1;
    mat.polygonOffsetUnits = -1;
    return mat;
  }

  /**
   * Synchronizes dynamic wet-weather PBR state on road asphalt and road lane markings
   * without introducing high-frequency noise or glitter when dry.
   */
  public static applyWetWeatherState(wetnessFactor: number): void {
    const w = THREE.MathUtils.clamp(wetnessFactor, 0, 1);
    MaterialLibrary.getInstance().setWetness(w);
    for (const mat of this.markingMaterialsCache.values()) {
      mat.roughness = THREE.MathUtils.lerp(0.88, 0.36, w);
      mat.metalness = 0.0;
      mat.envMap = MaterialLibrary.getGlobalEnvMap();
      mat.envMapIntensity = THREE.MathUtils.lerp(0.25, 0.45, w);
      mat.needsUpdate = true;
    }
  }

  /**
   * Mengambil material ghost preview transparan yang konsisten dengan tipe jalan
   */
  public static getPreviewMaterial(type: RoadType, isValid: boolean): THREE.Material {
    if (!isValid) {
      if (!this.invalidPreviewMaterial) {
        this.invalidPreviewMaterial = new THREE.MeshBasicMaterial({
          color: 0xff3b30,
          transparent: true,
          opacity: 0.65,
          depthWrite: false,
          side: THREE.DoubleSide,
          polygonOffset: true,
          polygonOffsetFactor: -2,
          polygonOffsetUnits: -2,
        });
      }
      return this.invalidPreviewMaterial;
    }

    const cacheKey = `preview_${type}`;
    if (this.previewMaterialsCache.has(cacheKey)) {
      return this.previewMaterialsCache.get(cacheKey)!;
    }

    const matLib = MaterialLibrary.getInstance();
    let refKey = 'road_asphalt';
    let color: number = 0xcbd2d9;

    if (type === 'pedestrian') {
      refKey = 'paving';
      color = 0xd8dce0;
    } else if (type === 'cycle') {
      refKey = 'cycle_track';
      color = 0x2e6f40;
    } else if (type === 'alley') {
      refKey = 'road_alley';
      color = 0xa3acb5;
    }

    const refMat = matLib.getMaterial(refKey);
    const mat = new THREE.MeshStandardMaterial({
      map: refMat.map,
      normalMap: refMat.normalMap,
      roughnessMap: refMat.roughnessMap,
      normalScale: new THREE.Vector2(0.70, 0.70),
      bumpMap: null,
      color,
      roughness: 0.89,
      metalness: 0.0,
      envMap: MaterialLibrary.getGlobalEnvMap(),
      envMapIntensity: 0.28,
      transparent: true,
      opacity: 0.84,
      depthWrite: false,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: -2,
      polygonOffsetUnits: -2,
    });

    matLib.registerExternalEnvMapMaterial(mat);
    this.previewMaterialsCache.set(cacheKey, mat);
    return mat;
  }
}
