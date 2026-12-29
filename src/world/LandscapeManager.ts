import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { MaterialLibrary } from '../materials/MaterialLibrary';
import { freezeStaticHierarchy } from '../core/engine/MatrixOptimizer';
import { normalizeGeometryForBatch } from '../core/engine/BatchGeometryHelper';
import { PolygonMath, Vec2D } from '../core/math/PolygonMath';
import { LotParcel } from '../zones/ZoneTypes';
import { applyFoliageSubsurfaceShader, applyWindShader } from '../materials/WindShader';
import { AestheticLandscapeBuilder, HERO_LANDMARK_SLOTS } from './AestheticLandscapeBuilder';
import { InstancedWorldBatcher, InstancedPartSpec } from './InstancedWorldBatcher';
import { blenderAssetManager } from '../assets/BlenderAssetManager';
import { ROAD_PROFILES } from '../roads/RoadTypes';
import { WasmCoreBridge, type WasmCoreInstance } from '../wasm/WasmCoreBridge';
import type { Terrain } from './Terrain';
import type { RoadManager } from '../roads/RoadManager';
import type { BuildingManager } from '../buildings/BuildingManager';

export type LandscapeType =
  // Standard Ecological & Hydrological Elements
  | 'grass_garden'
  | 'grass_patch'
  | 'paving_block'
  | 'paving_patch'
  | 'shade_tree'
  | 'tree'
  | 'shrub'
  | 'bush_tropical'
  | 'tree_rain'
  | 'tree_banyan'
  | 'tree_palm'
  | 'tree_coconut_palm'
  | 'tree_tabebuya'
  | 'tree_tabebuia'
  | 'tree_pine'
  | 'tree_highland_pine'
  | 'stepping_stones'
  | 'well'
  | 'biopore'
  | 'river_segment'
  | 'retention_pond'
  | 'bioswale_channel'
  // Kategori 1: Pohon & Flora Estetik Nusantara
  | 'tree_tabebuya_pink'
  | 'tree_tabebuya_gold'
  | 'tree_flamboyan'
  | 'tree_frangipani'
  | 'tree_banyan_kurung'
  | 'flora_bougainvillea_arch'
  | 'flora_yellow_bamboo'
  | 'flora_lotus_water'
  | 'tree_asam_jawa'
  // Kategori 2: Patung, Monumen, & Tetenger Kota
  | 'monument_tugu_jogja'
  | 'sculpture_kinetic_steel'
  | 'sculpture_candi_stone'
  | 'sculpture_wayang_corten'
  | 'fountain_reflecting_pool'
  | 'monument_clock_tower'
  // Kategori 3: Furnitur Jalan & Estetika Malam
  | 'street_malioboro_bollards'
  | 'street_festoon_lights'
  | 'street_timber_pergola'
  | 'gate_candi_bentar'
  | 'street_garden_lanterns'
  // Kategori 4: Ruang Publik & Tepian Air
  | 'plaza_mini_amphitheater'
  | 'waterfront_wood_deck'
  | 'bridge_green_pedestrian'
  | 'pavilion_garden_gazebo'
  // Kategori 5: Arscity v11.0 Hero Landmarks (Blender 4.2 Draco .GLB + PBR Fallback)
  | 'hero_tugu_nusantara'
  | 'hero_gapura_nusantara'
  | 'hero_kios_angkringan'
  | 'hero_ornate_street_lamp';

export interface LandscapeItem {
  id: string;
  type: LandscapeType;
  position: THREE.Vector3;
  rotationY?: number;
  scale?: number;
  width?: number; // for rectangular patches (garden/paving/river/swale/deck/bridge)
  length?: number;
  radius?: number; // for circular items (trees: 3m canopy, wells, biopore, pond, fountain)
  lotId?: string;
  userData?: Record<string, any>;
}

import { springAnimator } from '../core/engine/SpringAnimator';
import { constructionAnimator } from '../core/ConstructionAnimator';

export class LandscapeManager {
  private static activeManagers: Set<LandscapeManager> = new Set();

  public static setNightGlow(factor: number): void {
    for (const mgr of LandscapeManager.activeManagers) {
      mgr.updateNightGlow(factor);
    }
  }

  public items: Map<string, LandscapeItem> = new Map();
  public masterGroup: THREE.Group;
  public readonly instancedBatcher: InstancedWorldBatcher;
  private scene: THREE.Scene;
  private itemGroups: Map<string, THREE.Group> = new Map();
  private speciesPrototypes: Map<string, { group: THREE.Group; defaultRadius: number }> = new Map();
  private nextId: number = 1;

  private static readonly BATCHABLE_TREE_DEFAULTS: Partial<Record<LandscapeType, number>> = {
    shade_tree: 2.5,
    tree: 2.5,
    shrub: 1.0,
    bush_tropical: 1.1,
    tree_rain: 4.0,
    tree_banyan: 6.5,
    tree_banyan_kurung: 6.5,
    tree_palm: 2.5,
    tree_coconut_palm: 2.8,
    tree_tabebuya: 3.0,
    tree_tabebuia: 3.0,
    tree_tabebuya_pink: 3.0,
    tree_tabebuya_gold: 3.0,
    tree_flamboyan: 3.8,
    tree_frangipani: 2.0,
    tree_asam_jawa: 3.4,
    tree_pine: 2.4,
    tree_highland_pine: 2.4,
  };

  public is2DSymbolMode: boolean = false;
  public onLandscapeUpdated?: () => void;
  private orbitFullDetailApplied: boolean = false;
  private firstPersonFullDetailApplied: boolean = false;
  private wasmCore: WasmCoreInstance | null = null;
  private staticLandscapeBatches: THREE.BatchedMesh[] = [];
  private staticLandscapeBatchedSources: THREE.Mesh[] = [];
  private batchLandscapeSlotLookup: WeakMap<THREE.BatchedMesh, string[]> = new WeakMap();
  private staticLandscapeBatchDirty: boolean = false;

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = core;
  }

  public set2DSymbolMode(enabled: boolean): void {
    this.is2DSymbolMode = enabled;
  }

  public get elements(): LandscapeItem[] {
    return Array.from(this.items.values());
  }

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    if (scene && scene.userData) {
      scene.userData._activeLandscapeManager = this;
    }
    this.masterGroup = new THREE.Group();
    this.masterGroup.name = 'LandscapeMasterGroup';
    scene.add(this.masterGroup);
    this.instancedBatcher = new InstancedWorldBatcher(this.masterGroup, 'LandscapeInstancedTrees');
    LandscapeManager.activeManagers.add(this);
  }

  private getCanonicalSpeciesKey(type: LandscapeType): string | null {
    if (!(type in LandscapeManager.BATCHABLE_TREE_DEFAULTS)) return null;
    if (type === 'tree') return 'shade_tree';
    if (type === 'tree_tabebuya' || type === 'tree_tabebuia') return 'tree_tabebuya_pink';
    if (type === 'tree_banyan') return 'tree_banyan_kurung';
    return type;
  }

  private ensureSpeciesPrototype(type: LandscapeType): { speciesKey: string; group: THREE.Group; defaultRadius: number } | null {
    const speciesKey = this.getCanonicalSpeciesKey(type);
    if (!speciesKey) return null;

    const existing = this.speciesPrototypes.get(speciesKey);
    if (existing) {
      return { speciesKey, ...existing };
    }

    const defaultRadius = LandscapeManager.BATCHABLE_TREE_DEFAULTS[speciesKey as LandscapeType] ?? 3.0;
    const protoItem: LandscapeItem = {
      id: `__proto_${speciesKey}`,
      type: speciesKey as LandscapeType,
      position: new THREE.Vector3(0, 0, 0),
      rotationY: 0,
      radius: defaultRadius,
    };
    const protoGroup = this.buildMeshForItem(protoItem);
    protoGroup.position.set(0, 0, 0);
    protoGroup.rotation.set(0, 0, 0);
    protoGroup.scale.set(1, 1, 1);
    protoGroup.updateMatrixWorld(true);

    // Extract <= 2 draw-call parts per species (trunk + canopy) for InstancedWorldBatcher
    const meshList: THREE.Mesh[] = [];
    protoGroup.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        meshList.push(child as THREE.Mesh);
      }
    });

    const parts: InstancedPartSpec[] = [];
    if (meshList.length > 0) {
      const primary = meshList[0];
      const primaryGeom = primary.geometry.clone();
      primary.updateMatrix();
      if (!primary.matrix.equals(new THREE.Matrix4())) {
        primaryGeom.applyMatrix4(primary.matrix);
      }
      primaryGeom.computeBoundingBox();
      parts.push({
        name: `${speciesKey}_part0_trunk`,
        geometry: primaryGeom,
        material: Array.isArray(primary.material) ? primary.material[0] : primary.material,
        castShadow: primary.castShadow,
        receiveShadow: primary.receiveShadow,
        frustumCulled: false,
      });

      if (meshList.length >= 2) {
        const canopyMesh = meshList[1];
        const canopyGeom = canopyMesh.geometry.clone();
        canopyMesh.updateMatrix();
        if (!canopyMesh.matrix.equals(new THREE.Matrix4())) {
          canopyGeom.applyMatrix4(canopyMesh.matrix);
        }
        canopyGeom.computeBoundingBox();
        const canopyMat = Array.isArray(canopyMesh.material) ? canopyMesh.material[0] : canopyMesh.material;
        if (canopyMat && !canopyMat.userData?.hasWindShader) {
          applyWindShader(canopyMat);
        }
        parts.push({
          name: `${speciesKey}_part1_canopy`,
          geometry: canopyGeom,
          material: canopyMat,
          castShadow: canopyMesh.castShadow,
          receiveShadow: canopyMesh.receiveShadow,
          frustumCulled: false,
        });
      } else {
        const soloMat = parts[0]?.material;
        if (soloMat && !soloMat.userData?.hasWindShader) {
          applyWindShader(soloMat);
        }
      }
    }

    if (parts.length > 0) {
      this.instancedBatcher.registerSpecies(speciesKey, parts, 64);
    }

    this.speciesPrototypes.set(speciesKey, { group: protoGroup, defaultRadius });
    return { speciesKey, group: protoGroup, defaultRadius };
  }

  private createInstancedProxyGroup(item: LandscapeItem, protoGroup: THREE.Group, scaleFactor: number, speciesKey: string): THREE.Group {
    // Detached zero-draw-call inspection proxy sharing prototype geometries (never added to scene/masterGroup)
    const proxy = protoGroup.clone(true);
    proxy.name = `Landscape_${item.id}`;
    proxy.position.copy(item.position);
    proxy.rotation.set(0, item.rotationY || 0, 0);
    proxy.scale.setScalar(scaleFactor);
    proxy.userData = {
      landscapeId: item.id,
      type: item.type,
      isInstancedProxy: true,
      speciesKey,
      baseScaleFactor: scaleFactor,
      onTransformChanged: (g: THREE.Group) => {
        g.updateMatrix();
        this.instancedBatcher.updateInstanceMatrix(item.id, g.matrix);
      },
    };
    freezeStaticHierarchy(proxy);
    proxy.updateMatrix();
    proxy.updateMatrixWorld(true);
    return proxy;
  }

  public resolveHitToItemId(hit: THREE.Intersection): string | null {
    const obj = hit?.object as any;
    if (obj && obj.isBatchedMesh && typeof (hit as any).batchId === 'number') {
      const lookup = this.batchLandscapeSlotLookup.get(obj as THREE.BatchedMesh);
      const itemId = lookup?.[(hit as any).batchId];
      if (itemId) return itemId;
    }
    return this.instancedBatcher.resolveHitToItemId(hit);
  }

  public getItemBoundingBox(id: string): THREE.Box3 | null {
    const instBox = this.instancedBatcher.getInstanceBoundingBox(id);
    if (instBox) return instBox;
    const grp = this.itemGroups.get(id);
    if (!grp) return null;
    return new THREE.Box3().setFromObject(grp);
  }

  public addItem(
    item: LandscapeItem,
    options?: { skipAnimation?: boolean; duration?: number; delay?: number }
  ): LandscapeItem {
    this.items.set(item.id, item);

    const protoInfo = this.ensureSpeciesPrototype(item.type);
    if (protoInfo) {
      const scaleFactor = item.radius
        ? Math.max(0.25, item.radius / protoInfo.defaultRadius)
        : Math.max(0.25, item.scale ?? 1.0);
      const proxyGroup = this.createInstancedProxyGroup(item, protoInfo.group, scaleFactor, protoInfo.speciesKey);
      this.itemGroups.set(item.id, proxyGroup);

      this.instancedBatcher.upsertInstance(item.id, protoInfo.speciesKey, proxyGroup.matrix, {
        userData: { landscapeId: item.id, type: item.type },
      });
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      this.orbitFullDetailApplied = false;
      this.firstPersonFullDetailApplied = false;

      if (!options?.skipAnimation) {
        constructionAnimator.animateLandscapePlacement(proxyGroup, {
          duration: options?.duration,
          delay: options?.delay,
        });
      } else {
        proxyGroup.matrixAutoUpdate = false;
      }

      if (this.onLandscapeUpdated) this.onLandscapeUpdated();
      return item;
    }

    const group = this.buildMeshForItem(item);

    // Tahap 2 (T2.5): Freeze static matrix hierarchy for landscape items
    freezeStaticHierarchy(group);

    this.masterGroup.add(group);
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.itemGroups.set(item.id, group);
    if (this.lastNightGlowFactor > 0.001) {
      this.applyNightGlowToGroup(group, this.lastNightGlowFactor);
    }
    this.orbitFullDetailApplied = false;
    this.firstPersonFullDetailApplied = false;

    if (!options?.skipAnimation) {
      constructionAnimator.animateLandscapePlacement(group, {
        duration: options?.duration,
        delay: options?.delay,
      });
    } else {
      group.matrixAutoUpdate = false;
    }

    if (this.onLandscapeUpdated) this.onLandscapeUpdated();
    return item;
  }

  public getItemMesh(id: string): THREE.Group | undefined {
    return this.itemGroups.get(id);
  }

  /**
   * Checks whether a 2D position (x, z) falls inside any body of water, retention pond, or pool.
   */
  public isPositionInWater(x: number, z: number, padding: number = 0.5): boolean {
    for (const item of this.items.values()) {
      if (item.type === 'retention_pond') {
        const hw = ((item.width || 16) / 2) + padding;
        const hl = ((item.length || 16) / 2) + padding;
        const dx = Math.abs(x - item.position.x);
        const dz = Math.abs(z - item.position.z);
        if (dx <= hw && dz <= hl) {
          return true;
        }
      } else if (item.type === 'fountain_reflecting_pool') {
        const rad = (item.radius || 4.2) + padding;
        const dx = x - item.position.x;
        const dz = z - item.position.z;
        if (dx * dx + dz * dz <= rad * rad) {
          return true;
        }
      } else if (item.type === 'river_segment') {
        const hw = ((item.width || 12) / 2) + padding;
        const hl = ((item.length || 20) / 2) + padding;
        const dx = Math.abs(x - item.position.x);
        const dz = Math.abs(z - item.position.z);
        if (dx <= hw && dz <= hl) {
          return true;
        }
      }
    }
    return false;
  }

  public updateItemPosition(id: string, newPos: THREE.Vector3): void {
    const item = this.items.get(id);
    if (!item) return;
    if (this.staticLandscapeBatches.length > 0) {
      this.restoreStaticLandscapeSourceMeshes();
      this.staticLandscapeBatchDirty = true;
    }
    item.position.copy(newPos);
    const group = this.itemGroups.get(id);
    if (group) {
      group.position.copy(newPos);
      group.userData._cachedBoundingSphere = undefined;
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      group.updateMatrix();
      group.updateMatrixWorld(true);
      if (group.userData?.isInstancedProxy) {
        this.instancedBatcher.updateInstanceMatrix(id, group.matrix);
      }
    } else if (this.instancedBatcher.hasInstance(id)) {
      this.instancedBatcher.updateInstancePosition(id, newPos);
    }
    if (this.onLandscapeUpdated) {
      this.onLandscapeUpdated();
    }
  }

  public createItem(
    type: LandscapeType,
    position: THREE.Vector3,
    options: { width?: number; length?: number; radius?: number } = {}
  ): LandscapeItem {
    const id = `land_${this.nextId++}`;
    let defaultWidth: number | undefined;
    let defaultLength: number | undefined;
    let defaultRadius: number | undefined;

    if (type === 'grass_garden' || type === 'paving_block') {
      defaultWidth = 4;
      defaultLength = 4;
    } else if (type === 'river_segment') {
      defaultWidth = 12;
      defaultLength = 24;
    } else if (type === 'retention_pond') {
      defaultWidth = 16;
      defaultLength = 16;
      defaultRadius = 8;
    } else if (type === 'bioswale_channel') {
      defaultWidth = 3;
      defaultLength = 12;
    } else if (type === 'shade_tree' || type === 'tree') {
      defaultRadius = 2.5;
    } else if (type === 'well') {
      defaultRadius = 0.8;
    } else if (type === 'biopore') {
      defaultRadius = 0.25;
    } else if (type === 'tree_tabebuya' || type === 'tree_tabebuia' || type === 'tree_tabebuya_pink' || type === 'tree_tabebuya_gold') {
      defaultRadius = 3.0;
    } else if (type === 'tree_flamboyan') {
      defaultRadius = 3.8;
    } else if (type === 'tree_frangipani') {
      defaultRadius = 2.0;
    } else if (type === 'tree_banyan' || type === 'tree_banyan_kurung') {
      defaultRadius = 6.5;
    } else if (type === 'tree_rain') {
      defaultRadius = 4.0;
    } else if (type === 'tree_palm') {
      defaultRadius = 2.5;
    } else if (type === 'tree_coconut_palm') {
      defaultRadius = 2.8;
    } else if (type === 'tree_pine' || type === 'tree_highland_pine') {
      defaultRadius = 2.4;
    } else if (type === 'bush_tropical') {
      defaultRadius = 1.1;
    } else if (type === 'flora_bougainvillea_arch') {
      defaultWidth = 3.0;
      defaultLength = 1.8;
    } else if (type === 'flora_yellow_bamboo') {
      defaultWidth = 1.6;
      defaultLength = 0.9;
    } else if (type === 'flora_lotus_water') {
      defaultRadius = 2.4;
    } else if (type === 'tree_asam_jawa') {
      defaultRadius = 3.4;
    } else if (type === 'monument_tugu_jogja') {
      defaultWidth = 4.6;
      defaultLength = 4.6;
    } else if (type === 'sculpture_kinetic_steel') {
      defaultRadius = 1.6;
    } else if (type === 'sculpture_candi_stone') {
      defaultWidth = 2.4;
      defaultLength = 2.4;
    } else if (type === 'sculpture_wayang_corten') {
      defaultWidth = 2.6;
      defaultLength = 1.0;
    } else if (type === 'fountain_reflecting_pool') {
      defaultRadius = 4.2;
    } else if (type === 'monument_clock_tower') {
      defaultWidth = 3.2;
      defaultLength = 3.2;
    } else if (type === 'street_malioboro_bollards') {
      defaultWidth = 1.4;
      defaultLength = 3.8;
    } else if (type === 'street_festoon_lights') {
      defaultWidth = 1.0;
      defaultLength = 8.0;
    } else if (type === 'street_timber_pergola') {
      defaultWidth = 4.0;
      defaultLength = 2.4;
    } else if (type === 'gate_candi_bentar') {
      defaultWidth = 6.0;
      defaultLength = 2.0;
    } else if (type === 'street_garden_lanterns') {
      defaultWidth = 1.0;
      defaultLength = 4.2;
    } else if (type === 'plaza_mini_amphitheater') {
      defaultRadius = 7.5;
    } else if (type === 'waterfront_wood_deck') {
      defaultWidth = 8.0;
      defaultLength = 4.2;
    } else if (type === 'bridge_green_pedestrian') {
      defaultWidth = 3.2;
      defaultLength = 14.0;
    } else if (type === 'pavilion_garden_gazebo') {
      defaultWidth = 3.6;
      defaultLength = 3.6;
    } else if (type === 'hero_tugu_nusantara') {
      defaultWidth = 5.6;
      defaultLength = 5.6;
    } else if (type === 'hero_gapura_nusantara') {
      defaultWidth = 8.6;
      defaultLength = 3.0;
    } else if (type === 'hero_kios_angkringan') {
      defaultWidth = 4.2;
      defaultLength = 2.6;
    } else if (type === 'hero_ornate_street_lamp') {
      defaultWidth = 2.4;
      defaultLength = 0.8;
    }

    const item: LandscapeItem = {
      id,
      type,
      position: position.clone(),
      width: options.width ?? defaultWidth,
      length: options.length ?? defaultLength,
      radius: options.radius ?? defaultRadius,
    };

    return this.addItem(item);
  }

  public removeItem(id: string): boolean {
    if (!this.items.has(id)) return false;
    if (this.staticLandscapeBatches.length > 0) {
      this.restoreStaticLandscapeSourceMeshes();
      this.staticLandscapeBatchDirty = true;
    }

    this.instancedBatcher.removeInstance(id);

    const group = this.itemGroups.get(id);
    if (group) {
      constructionAnimator.cancelAnimation(group);
      if (!group.userData?.isInstancedProxy) {
        this.masterGroup.remove(group);
        this.disposeGroup(group);
      }
      this.itemGroups.delete(id);
    }
    this.masterGroup.userData._cachedBoundingSphere = undefined;

    this.items.delete(id);
    if (this.onLandscapeUpdated) this.onLandscapeUpdated();
    return true;
  }

  private buildMeshForItem(item: LandscapeItem): THREE.Group {
    const matLib = MaterialLibrary.getInstance();

    const isAesthetic =
      item.type.startsWith('tree_') ||
      item.type === 'bush_tropical' ||
      item.type.startsWith('flora_') ||
      item.type.startsWith('monument_') ||
      item.type.startsWith('sculpture_') ||
      item.type === 'fountain_reflecting_pool' ||
      item.type.startsWith('street_') ||
      item.type === 'gate_candi_bentar' ||
      item.type.startsWith('plaza_') ||
      item.type.startsWith('waterfront_') ||
      item.type.startsWith('bridge_') ||
      item.type.startsWith('pavilion_') ||
      item.type.startsWith('hero_');

    if (isAesthetic) {
      return AestheticLandscapeBuilder.buildMesh(item, matLib);
    }

    const group = new THREE.Group();
    group.name = `Landscape_${item.id}`;
    group.position.copy(item.position);
    group.userData = { landscapeId: item.id, type: 'landscape' };

    switch (item.type) {
      case 'grass_garden':
      case 'grass_patch': {
        const w = item.width || 4;
        const l = item.length || 4;
        const geom = new THREE.PlaneGeometry(w, l);
        geom.rotateX(-Math.PI / 2);
        const mat = matLib.getMaterial('grass');
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.y = 0.04; // slightly above terrain/lot
        mesh.receiveShadow = true;
        group.add(mesh);
        break;
      }

      case 'paving_block':
      case 'paving_patch': {
        const w = item.width || 4;
        const l = item.length || 4;
        const geom = new THREE.PlaneGeometry(w, l);
        geom.rotateX(-Math.PI / 2);
        const mat = matLib.getMaterial('paving');
        const mesh = new THREE.Mesh(geom, mat);
        mesh.position.y = 0.04;
        mesh.receiveShadow = true;
        group.add(mesh);
        break;
      }

      case 'shade_tree':
      case 'tree': {
        const rad = item.radius || 2.5;
        const scaleFactor = rad / 2.5;

        const finalTrunkGeom = AestheticLandscapeBuilder.buildNaturalBranchingTrunk({
          trunkHeight: 2.75 * scaleFactor,
          baseRadius: 0.32 * scaleFactor,
          forkRadius: 0.21 * scaleFactor,
          leaderHeight: 4.35 * scaleFactor,
          leanX: 0.06 * scaleFactor,
          leanZ: 0.04 * scaleFactor,
          branches: [
            { startY: 2.45 * scaleFactor, azimuthRad: 0.35, tiltRad: 0.56, length: 1.90 * scaleFactor, rBottom: 0.15 * scaleFactor, rTop: 0.07 * scaleFactor },
            { startY: 2.55 * scaleFactor, azimuthRad: 2.40, tiltRad: 0.54, length: 1.85 * scaleFactor, rBottom: 0.14 * scaleFactor, rTop: 0.07 * scaleFactor },
            { startY: 2.40 * scaleFactor, azimuthRad: 4.45, tiltRad: 0.56, length: 1.85 * scaleFactor, rBottom: 0.14 * scaleFactor, rTop: 0.07 * scaleFactor },
          ],
        });
        const trunkMat = matLib.getMaterial('bark', { color: 0x8f755f, roughness: 0.92 });

        const finalCanopyGeom = AestheticLandscapeBuilder.buildOrganicCanopyCluster(
          [
            { x: 0, y: 4.65 * scaleFactor, z: 0, rx: rad * 0.68, ry: rad * 0.44, rz: rad * 0.68 },
            { x: -rad * 0.55, y: 4.30 * scaleFactor, z: rad * 0.28, rx: rad * 0.52, ry: rad * 0.36, rz: rad * 0.52 },
            { x: rad * 0.56, y: 4.38 * scaleFactor, z: -rad * 0.24, rx: rad * 0.52, ry: rad * 0.36, rz: rad * 0.52 },
            { x: rad * 0.18, y: 4.22 * scaleFactor, z: rad * 0.54, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.48 },
            { x: -rad * 0.24, y: 4.44 * scaleFactor, z: -rad * 0.52, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.48 },
            { x: 0.05 * rad, y: 5.02 * scaleFactor, z: -0.05 * rad, rx: rad * 0.48, ry: rad * 0.34, rz: rad * 0.48 },
          ],
          2.9
        );

        // Enforce trunk root base strictly at local Y = 0.0 (never center())
        finalTrunkGeom.computeBoundingBox();
        const trunkMinY = finalTrunkGeom.boundingBox ? finalTrunkGeom.boundingBox.min.y : 0;
        if (Math.abs(trunkMinY) > 1e-4) {
          finalTrunkGeom.translate(0, -trunkMinY, 0);
          finalTrunkGeom.computeBoundingBox();
          finalCanopyGeom.translate(0, -trunkMinY, 0);
          finalCanopyGeom.computeBoundingBox();
        }

        const trunkMesh = new THREE.Mesh(finalTrunkGeom, trunkMat);
        trunkMesh.castShadow = true;
        trunkMesh.receiveShadow = true;
        group.add(trunkMesh);

        const canopyMat = matLib.getPooledStandardMaterial('landscape_shade_tree_canopy', () => {
          const refFol = matLib.getMaterial('foliage');
          const mat = new THREE.MeshStandardMaterial({
            color: 0x7da468,
            map: refFol.map || null,
            normalMap: refFol.normalMap || null,
            normalScale: new THREE.Vector2(0.70, 0.70),
            roughnessMap: null,
            vertexColors: true,
            roughness: 0.88,
            metalness: 0.0,
            envMap: MaterialLibrary.getGlobalEnvMap(),
            envMapIntensity: 0.14,
          });
          mat.userData.allowEnvMap = true;
          matLib.registerExternalEnvMapMaterial(mat);
          applyFoliageSubsurfaceShader(mat);
          return mat;
        });

        const canopyMesh = new THREE.Mesh(finalCanopyGeom, canopyMat);
        canopyMesh.castShadow = true;
        canopyMesh.receiveShadow = true;
        group.add(canopyMesh);
        break;
      }

      case 'shrub': {
        // Multi-tier tropical shrubs & ferns anchored cleanly on local Y = 0.0
        const s1 = new THREE.DodecahedronGeometry(0.85, 1);
        s1.scale(1, 0.75, 1);
        s1.translate(0, 0.64, 0);
        const s2 = new THREE.DodecahedronGeometry(0.65, 1);
        s2.scale(1, 0.75, 1);
        s2.translate(0.5, 0.49, 0.2);
        const s3 = new THREE.DodecahedronGeometry(0.6, 1);
        s3.scale(1, 0.75, 1);
        s3.translate(-0.45, 0.45, -0.2);

        const shrubParts = [s1, s2, s3];
        const mergedShrub = mergeGeometries(shrubParts, false);
        if (mergedShrub) {
          shrubParts.forEach((g) => g.dispose());
        }
        const finalShrubGeom = mergedShrub || s1;
        finalShrubGeom.computeBoundingBox();
        const shrubMinY = finalShrubGeom.boundingBox ? finalShrubGeom.boundingBox.min.y : 0;
        if (Math.abs(shrubMinY) > 1e-4) {
          finalShrubGeom.translate(0, -shrubMinY, 0);
          finalShrubGeom.computeBoundingBox();
        }

        const shrubMat = matLib.getPooledStandardMaterial('landscape_shrub_mat', () => {
          const mat = new THREE.MeshStandardMaterial({
            color: 0x3d7025,
            roughness: 0.8,
            metalness: 0.02,
          });
          applyFoliageSubsurfaceShader(mat);
          return mat;
        });

        const shrubMesh = new THREE.Mesh(finalShrubGeom, shrubMat);
        shrubMesh.castShadow = false;
        shrubMesh.receiveShadow = true;
        group.add(shrubMesh);
        break;
      }

      case 'stepping_stones': {
        // Natural garden stepping stones
        const stoneMat = matLib.getMaterial('stone_plinth', { color: 0x64748b, roughness: 0.75 });
        const stoneGeom = new THREE.CylinderGeometry(0.42, 0.45, 0.06, 8);
        const stoneMesh = new THREE.Mesh(stoneGeom, stoneMat);
        stoneMesh.position.y = 0.03;
        stoneMesh.castShadow = false;
        stoneMesh.receiveShadow = true;
        group.add(stoneMesh);
        break;
      }

      case 'well': {
        // Sumur Resapan (Infiltration Well): precast concrete ring, river-stone collar, slotted cast-iron grate & subterranean percolation shaft (-3.0m)
        const r = item.radius || 0.95;
        const collarGeom = new THREE.CylinderGeometry(r * 1.28, r * 1.38, 0.14, 18);
        const collarMat = matLib.getMaterial('stone_plinth');
        const collarMesh = new THREE.Mesh(collarGeom, collarMat);
        collarMesh.position.y = 0.07;
        collarMesh.receiveShadow = true;
        group.add(collarMesh);

        const wellGeom = new THREE.CylinderGeometry(r, r * 1.04, 0.34, 18);
        const wellMat = matLib.getMaterial('concrete');
        const wellMesh = new THREE.Mesh(wellGeom, wellMat);
        wellMesh.position.y = 0.20;
        wellMesh.castShadow = true;
        wellMesh.receiveShadow = true;
        group.add(wellMesh);

        // Dark recessed drain basin + slotted cast-iron infiltration grate on top
        const basinMesh = new THREE.Mesh(
          new THREE.CylinderGeometry(r * 0.78, r * 0.78, 0.05, 16),
          matLib.getMaterial('dark_metal')
        );
        basinMesh.position.y = 0.36;
        group.add(basinMesh);

        const barMat = matLib.getMaterial('stone_candi', { color: 0x334155 });
        for (let bi = -2; bi <= 2; bi++) {
          const offset = bi * (r * 0.27);
          const barLen = Math.sqrt(Math.max(0.08, (r * 0.74) ** 2 - offset ** 2)) * 2;
          const bar = new THREE.Mesh(new THREE.BoxGeometry(barLen, 0.04, 0.06), barMat);
          bar.position.set(0, 0.39, offset);
          group.add(bar);
        }

        // Subterranean concrete percolation well shaft down to -3.0m
        const shaftGeom = new THREE.CylinderGeometry(r * 0.95, r * 0.95, 3.0, 16);
        const shaftMat = matLib.getMaterial('concrete');
        const shaftMesh = new THREE.Mesh(shaftGeom, shaftMat);
        shaftMesh.position.y = -1.5;
        shaftMesh.castShadow = false;
        shaftMesh.userData = { isSubsurface: true };
        group.add(shaftMesh);

        // Infiltration diffusion sphere at bottom of well (-3.0m) visible in subsurface X-Ray
        const bubbleGeom = new THREE.SphereGeometry(r * 2.2, 16, 16);
        const bubbleMat = matLib.getPooledBasicMaterial('landscape_well_bubble', () => new THREE.MeshBasicMaterial({
          color: 0x38bdf8,
          transparent: true,
          opacity: 0.42,
          wireframe: false
        }));
        const bubbleMesh = new THREE.Mesh(bubbleGeom, bubbleMat);
        bubbleMesh.position.y = -3.0;
        bubbleMesh.castShadow = false;
        bubbleMesh.userData = { isSubsurface: true };
        group.add(bubbleMesh);
        break;
      }

      case 'biopore': {
        // Lubang biopori cap + subterranean percolation shaft (-1.2m)
        const r = item.radius || 0.25;
        const bioGeom = new THREE.CylinderGeometry(r, r, 0.1, 12);
        const bioMat = matLib.getMaterial('dark_metal');
        const bioMesh = new THREE.Mesh(bioGeom, bioMat);
        bioMesh.position.y = 0.05;
        bioMesh.castShadow = false;
        group.add(bioMesh);

        // Subterranean pipe shaft down to -1.2m
        const pipeGeom = new THREE.CylinderGeometry(r * 0.85, r * 0.85, 1.2, 12);
        const pipeMat = matLib.getMaterial('concrete');
        const pipeMesh = new THREE.Mesh(pipeGeom, pipeMat);
        pipeMesh.position.y = -0.6;
        pipeMesh.castShadow = false;
        pipeMesh.userData = { isSubsurface: true };
        group.add(pipeMesh);

        // Cyan soil moisture dispersion sphere at bottom (-1.2m)
        const moistGeom = new THREE.SphereGeometry(0.65, 12, 12);
        const moistMat = matLib.getPooledBasicMaterial('landscape_biopore_moist', () => new THREE.MeshBasicMaterial({
          color: 0x00b4d8,
          transparent: true,
          opacity: 0.4,
          wireframe: false
        }));
        const moistMesh = new THREE.Mesh(moistGeom, moistMat);
        moistMesh.position.y = -1.2;
        moistMesh.castShadow = false;
        moistMesh.userData = { isSubsurface: true };
        group.add(moistMesh);
        break;
      }

      case 'river_segment': {
        const w = item.width || 12;
        const l = item.length || 24;

        // Riverbed substrate
        const bedGeom = new THREE.PlaneGeometry(w - 1.6, l);
        bedGeom.rotateX(-Math.PI / 2);
        const bedMat = matLib.getMaterial('soil');
        const bedMesh = new THREE.Mesh(bedGeom, bedMat);
        bedMesh.position.y = -0.05;
        group.add(bedMesh);

        // Animated / reflective water surface
        const waterGeom = new THREE.PlaneGeometry(w - 1.2, l);
        waterGeom.rotateX(-Math.PI / 2);
        const waterMat = matLib.getMaterial('water');
        const waterMesh = new THREE.Mesh(waterGeom, waterMat);
        waterMesh.position.y = 0.03;
        group.add(waterMesh);

        // Stone masonry embankment walls (Talud Batu Kali)
        const wallGeom = new THREE.BoxGeometry(0.8, 0.65, l);
        const wallMat = matLib.getMaterial('stone_plinth');

        const leftWall = new THREE.Mesh(wallGeom, wallMat);
        leftWall.position.set(-w / 2 + 0.4, 0.3, 0);
        leftWall.castShadow = true;
        leftWall.receiveShadow = true;
        group.add(leftWall);

        const rightWall = new THREE.Mesh(wallGeom, wallMat);
        rightWall.position.set(w / 2 - 0.4, 0.3, 0);
        rightWall.castShadow = true;
        rightWall.receiveShadow = true;
        group.add(rightWall);

        // GSS Buffer indicator lines (10m from river edge)
        const lineMat = new THREE.LineDashedMaterial({
          color: 0x007aff,
          dashSize: 1.5,
          gapSize: 1.0,
          transparent: true,
          opacity: 0.55
        });

        const halfL = l / 2;
        const gssOffset = w / 2 + 10.0;

        // Left GSS Line
        const leftGssGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(-gssOffset, 0.1, -halfL),
          new THREE.Vector3(-gssOffset, 0.1, halfL)
        ]);
        const leftGssLine = new THREE.Line(leftGssGeom, lineMat);
        leftGssLine.computeLineDistances();
        group.add(leftGssLine);

        // Right GSS Line
        const rightGssGeom = new THREE.BufferGeometry().setFromPoints([
          new THREE.Vector3(gssOffset, 0.1, -halfL),
          new THREE.Vector3(gssOffset, 0.1, halfL)
        ]);
        const rightGssLine = new THREE.Line(rightGssGeom, lineMat);
        rightGssLine.computeLineDistances();
        group.add(rightGssLine);
        break;
      }

      case 'retention_pond': {
        const w = item.width || 16;
        const l = item.length || 16;

        // Pond water surface
        const waterGeom = new THREE.PlaneGeometry(w - 1.6, l - 1.6);
        waterGeom.rotateX(-Math.PI / 2);
        const waterMat = matLib.getMaterial('water');
        const waterMesh = new THREE.Mesh(waterGeom, waterMat);
        waterMesh.position.y = 0.04;
        group.add(waterMesh);

        // Stone plinth border coping (consolidated into single draw call)
        const copingMat = matLib.getMaterial('stone_plinth');
        const northG = new THREE.BoxGeometry(w, 0.45, 0.8);
        northG.translate(0, 0.22, -l / 2 + 0.4);
        const southG = new THREE.BoxGeometry(w, 0.45, 0.8);
        southG.translate(0, 0.22, l / 2 - 0.4);
        const westG = new THREE.BoxGeometry(0.8, 0.45, l - 1.6);
        westG.translate(-w / 2 + 0.4, 0.22, 0);
        const eastG = new THREE.BoxGeometry(0.8, 0.45, l - 1.6);
        eastG.translate(w / 2 - 0.4, 0.22, 0);

        const copingParts = [northG, southG, westG, eastG];
        const mergedCoping = mergeGeometries(copingParts, false);
        if (mergedCoping) {
          copingParts.forEach((g) => g.dispose());
        }
        const copingMesh = new THREE.Mesh(mergedCoping || northG, copingMat);
        copingMesh.castShadow = true;
        copingMesh.receiveShadow = true;
        group.add(copingMesh);
        break;
      }

      case 'bioswale_channel': {
        // Taman Resapan (Bioswale): engineered stone curb, river-pebble infiltration channel & lush wetland sedge/iris clumps
        const w = item.width || 3.4;
        const l = item.length || 12.0;

        // Vegetated sunken bio-retention bed (lifted cleanly above paving/grass)
        const grassGeom = new THREE.BoxGeometry(w, 0.14, l);
        const grassMat = matLib.getMaterial('grass');
        const grassMesh = new THREE.Mesh(grassGeom, grassMat);
        grassMesh.position.y = 0.09;
        grassMesh.receiveShadow = true;
        group.add(grassMesh);

        // Permeable river-pebble infiltration spine along center
        const rockGeom = new THREE.BoxGeometry(w * 0.44, 0.16, l - 0.5);
        const rockMat = matLib.getMaterial('stone_plinth');
        const rockMesh = new THREE.Mesh(rockGeom, rockMat);
        rockMesh.position.y = 0.11;
        rockMesh.receiveShadow = true;
        group.add(rockMesh);

        // Low granite border curbs with stormwater curb-cuts
        const curbMat = matLib.getMaterial('concrete');
        const curbGeo = new THREE.BoxGeometry(0.22, 0.28, l);
        for (const sx of [-w * 0.5 + 0.11, w * 0.5 - 0.11]) {
          const curb = new THREE.Mesh(curbGeo, curbMat);
          curb.position.set(sx, 0.16, 0);
          curb.castShadow = true;
          curb.receiveShadow = true;
          group.add(curb);
        }

        // Lush bio-retention sedge tufts & decorative river boulders along swale edges
        const sedgeMat = matLib.getPooledStandardMaterial('bioswale_sedge_v9', () => new THREE.MeshStandardMaterial({
          color: 0x3b7a3e,
          roughness: 0.82,
          metalness: 0.0,
        }));
        const reedMat = matLib.getPooledStandardMaterial('bioswale_reed_v9', () => new THREE.MeshStandardMaterial({
          color: 0x65a30d,
          roughness: 0.78,
          metalness: 0.0,
        }));
        const boulderMat = matLib.getMaterial('stone_candi', { color: 0x64748b });

        const tuftGeo = new THREE.ConeGeometry(0.36, 0.68, 6);
        const boulderGeo = new THREE.DodecahedronGeometry(0.24, 0);
        const steps = Math.max(4, Math.floor(l / 2.2));
        for (let i = 0; i < steps; i++) {
          const tz = -l * 0.42 + (i / Math.max(1, steps - 1)) * (l * 0.84);
          for (const side of [-1, 1]) {
            const tuft = new THREE.Mesh(tuftGeo, i % 2 === 0 ? sedgeMat : reedMat);
            tuft.position.set(side * (w * 0.30), 0.36, tz + (side * 0.25));
            tuft.scale.set(0.9 + (i % 3) * 0.15, 0.85 + (i % 2) * 0.28, 0.9);
            tuft.castShadow = true;
            group.add(tuft);
          }
          if (i % 2 === 0) {
            const rock = new THREE.Mesh(boulderGeo, boulderMat);
            rock.position.set((i % 4 === 0 ? -0.22 : 0.24), 0.14, tz);
            rock.scale.set(1.1, 0.65, 0.9);
            group.add(rock);
          }
        }
        break;
      }
    }

    return group;
  }

  /**
   * Calculate true green area inside a specific lot parcel
   */
  public getGreenAreaInLot(lot: LotParcel): number {
    const halfW = lot.width / 2;
    const halfL = lot.length / 2;
    let greenArea = 0;

    for (const item of this.items.values()) {
      const dx = Math.abs(item.position.x - lot.position.x);
      const dz = Math.abs(item.position.z - lot.position.z);

      if (dx <= halfW && dz <= halfL) {
        if (item.type === 'grass_garden' || item.type === 'grass_patch') {
          greenArea += (item.width || 4) * (item.length || 4);
        } else if (item.type === 'shade_tree' || item.type === 'tree') {
          const r = item.radius || 2.5;
          greenArea += Math.PI * r * r;
        } else if (item.type.startsWith('tree_')) {
          const r = item.radius || 3.0;
          greenArea += Math.PI * r * r;
        } else if (item.type === 'flora_bougainvillea_arch') {
          greenArea += (item.width || 3) * (item.length || 1.8) * 0.8;
        } else if (item.type === 'flora_yellow_bamboo') {
          greenArea += (item.width || 1.6) * (item.length || 0.9);
        } else if (item.type === 'flora_lotus_water') {
          const r = item.radius || 2.4;
          greenArea += Math.PI * r * r * 0.7;
        } else if (item.type === 'bioswale_channel') {
          greenArea += (item.width || 3) * (item.length || 12) * 0.85;
        } else if (item.type === 'retention_pond') {
          greenArea += (item.width || 16) * (item.length || 16) * 0.5;
        } else if (item.type === 'fountain_reflecting_pool') {
          const r = item.radius || 4.2;
          greenArea += Math.PI * r * r * 0.4;
        } else if (item.type === 'plaza_mini_amphitheater') {
          const r = item.radius || 7.5;
          greenArea += Math.PI * r * r * 0.35;
        } else if (item.type === 'pavilion_garden_gazebo') {
          greenArea += (item.width || 3.6) * (item.length || 3.6) * 0.5;
        }
      }
    }

    return Math.min(lot.areaM2, Math.round(greenArea * 10) / 10);
  }

  private lastNightGlowFactor: number = 0;

  private applyNightGlowToGroup(group: THREE.Group, clamped: number): void {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const m = child as THREE.Mesh;
        const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
        for (const rawMat of mats) {
          const mat = rawMat as THREE.MeshStandardMaterial;
          if (mat && 'emissive' in mat && (mat.userData?.isNightGlow || m.userData?.isNightGlow)) {
            const hexColor = mat.userData?.nightColor || m.userData?.nightColor || 0xffb347;
            mat.emissive.setHex(hexColor);
            const intensityScale = mat.userData?.isBlenderHeroLamp ? 2.6 : 1.8;
            mat.emissiveIntensity = clamped * intensityScale;
          }
        }
      }
    });
  }

  public updateNightGlow(factor: number): void {
    const clamped = THREE.MathUtils.clamp(factor, 0, 1);
    this.lastNightGlowFactor = clamped;
    for (const group of this.itemGroups.values()) {
      this.applyNightGlowToGroup(group, clamped);
    }
  }

  private disposeGroup(group: THREE.Group): void {
    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if (!mesh.userData?.isSharedGeometry) {
          mesh.geometry?.dispose();
        }
        if (mesh.material) {
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => {
              if (m.userData?.isInstanceMaterial) m.dispose();
            });
          } else if (mesh.material.userData?.isInstanceMaterial) {
            mesh.material.dispose();
          }
        }
      }
    });
  }

  public restoreStaticLandscapeSourceMeshes(): void {
    for (const b of this.staticLandscapeBatches) {
      this.masterGroup.remove(b);
      b.dispose();
    }
    this.staticLandscapeBatches = [];
    for (const m of this.staticLandscapeBatchedSources) {
      m.visible = true;
      if (m.userData) {
        delete m.userData._batchedIntoLandscape;
      }
    }
    this.staticLandscapeBatchedSources = [];
  }

  public rebuildStaticLandscapeBatches(): { batchesCreated: number; meshesConsolidated: number } {
    this.restoreStaticLandscapeSourceMeshes();
    this.staticLandscapeBatchDirty = false;

    interface LandBucket {
      material: THREE.Material;
      castShadow: boolean;
      needUv: boolean;
      needColor: boolean;
      items: Array<{ itemId: string; mesh: THREE.Mesh }>;
    }
    const buckets = new Map<string, LandBucket>();

    for (const [itemId, grp] of this.itemGroups.entries()) {
      if (!grp.visible || grp.userData?.isInstancedProxy || constructionAnimator.isActivelyStepping(grp)) {
        continue;
      }
      grp.updateMatrixWorld(true);
      grp.traverse((child) => {
        const mesh = child as THREE.Mesh;
        if (
          !mesh.isMesh ||
          (mesh as THREE.InstancedMesh).isInstancedMesh ||
          (mesh as any).isBatchedMesh ||
          !mesh.visible ||
          mesh.children.length > 0 ||
          Array.isArray(mesh.material) ||
          !mesh.material ||
          !mesh.geometry
        ) {
          return;
        }
        if (
          mesh.userData?.isSubsurface ||
          mesh.userData?.isAnimated ||
          mesh.userData?.isDynamic ||
          mesh.userData?.skipBatching ||
          mesh.userData?.isGlow ||
          mesh.userData?.isNightLight ||
          mesh.userData?.isWater ||
          mesh.name.toLowerCase().includes('glow') ||
          mesh.name.toLowerCase().includes('kinetic')
        ) {
          return;
        }
        let p: THREE.Object3D | null = mesh.parent;
        while (p && p !== grp) {
          if (!p.visible || p.userData?.isAnimated || p.userData?.isDynamic || p.userData?.isSubsurface) {
            return;
          }
          p = p.parent;
        }
        const posAttr = mesh.geometry.getAttribute('position');
        if (!posAttr || posAttr.count <= 0) return;

        const key = `${mesh.material.uuid}|${mesh.castShadow ? 'C1' : 'C0'}`;
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = {
            material: mesh.material,
            castShadow: mesh.castShadow,
            needUv: false,
            needColor: false,
            items: [],
          };
          buckets.set(key, bucket);
        }
        if (mesh.geometry.getAttribute('uv')) bucket.needUv = true;
        if (mesh.geometry.getAttribute('color')) bucket.needColor = true;
        bucket.items.push({ itemId, mesh });
      });
    }

    let batchesCreated = 0;
    let meshesConsolidated = 0;
    let idx = 0;
    for (const bucket of buckets.values()) {
      if (bucket.items.length < 2) continue;
      const normGeos: THREE.BufferGeometry[] = [];
      const tempDispose: THREE.BufferGeometry[] = [];
      let totalVerts = 0;
      let totalIndices = 0;
      for (const entry of bucket.items) {
        const ng = normalizeGeometryForBatch(entry.mesh.geometry, {
          includeUv: bucket.needUv,
          includeColor: bucket.needColor,
        });
        normGeos.push(ng);
        if (ng !== entry.mesh.geometry) tempDispose.push(ng);
        totalVerts += ng.getAttribute('position').count;
        totalIndices += ng.index ? ng.index.count : ng.getAttribute('position').count;
      }
      if (totalVerts <= 0) {
        for (const g of tempDispose) g.dispose();
        continue;
      }
      try {
        const batched = new THREE.BatchedMesh(
          bucket.items.length,
          totalVerts,
          Math.max(totalIndices, 1),
          bucket.material
        );
        batched.name = `BatchedLandscapeStatic_${idx++}`;
        batched.castShadow = bucket.castShadow;
        batched.receiveShadow = true;
        batched.frustumCulled = true;
        batched.matrixAutoUpdate = false;
        batched.updateMatrix();
        batched.userData.isStaticLandscapeBatchedMesh = true;
        const slotItemIds: string[] = [];
        for (let i = 0; i < bucket.items.length; i++) {
          const entry = bucket.items[i];
          const m = entry.mesh;
          const bid = batched.addGeometry(normGeos[i]);
          batched.setMatrixAt(bid, m.matrixWorld);
          batched.setVisibleAt(bid, true);
          slotItemIds[bid] = entry.itemId;
          m.visible = false;
          m.userData._batchedIntoLandscape = true;
          this.staticLandscapeBatchedSources.push(m);
          meshesConsolidated++;
        }
        batched.computeBoundingBox();
        batched.computeBoundingSphere();
        this.batchLandscapeSlotLookup.set(batched, slotItemIds);
        this.masterGroup.add(batched);
        this.staticLandscapeBatches.push(batched);
        batchesCreated++;
      } catch {
        for (const entry of bucket.items) {
          entry.mesh.visible = true;
          if (entry.mesh.userData) delete entry.mesh.userData._batchedIntoLandscape;
        }
      } finally {
        for (const g of tempDispose) g.dispose();
      }
    }
    return { batchesCreated, meshesConsolidated };
  }

  public flushStaticLandscapeBatches(): { batchesCreated: number; meshesConsolidated: number } {
    if (this.staticLandscapeBatchDirty || this.staticLandscapeBatches.length === 0) {
      return this.rebuildStaticLandscapeBatches();
    }
    return { batchesCreated: this.staticLandscapeBatches.length, meshesConsolidated: this.staticLandscapeBatchedSources.length };
  }

  public rebuildAll(): void {
    this.restoreStaticLandscapeSourceMeshes();
    this.instancedBatcher.clearAll();
    for (const grp of this.itemGroups.values()) {
      constructionAnimator.cancelAnimation(grp);
      if (!grp.userData?.isInstancedProxy) {
        this.masterGroup.remove(grp);
        this.disposeGroup(grp);
      }
    }
    this.itemGroups.clear();

    for (const item of this.items.values()) {
      const protoInfo = this.ensureSpeciesPrototype(item.type);
      if (protoInfo) {
        const scaleFactor = item.radius
          ? Math.max(0.25, item.radius / protoInfo.defaultRadius)
          : Math.max(0.25, item.scale ?? 1.0);
        const proxyGroup = this.createInstancedProxyGroup(item, protoInfo.group, scaleFactor, protoInfo.speciesKey);
        this.itemGroups.set(item.id, proxyGroup);
        this.instancedBatcher.upsertInstance(item.id, protoInfo.speciesKey, proxyGroup.matrix, {
          userData: { landscapeId: item.id, type: item.type },
        });
      } else {
        const group = this.buildMeshForItem(item);
        freezeStaticHierarchy(group);
        this.masterGroup.add(group);
        this.itemGroups.set(item.id, group);
      }
    }
    this.orbitFullDetailApplied = false;
    this.firstPersonFullDetailApplied = false;
    if (this.onLandscapeUpdated) this.onLandscapeUpdated();
  }

  public clearAll(): void {
    this.restoreStaticLandscapeSourceMeshes();
    this.instancedBatcher.clearAll();
    for (const grp of this.itemGroups.values()) {
      constructionAnimator.cancelAnimation(grp);
      if (!grp.userData?.isInstancedProxy) {
        this.masterGroup.remove(grp);
        this.disposeGroup(grp);
      }
    }
    this.items.clear();
    this.itemGroups.clear();
    this.itemZones.clear();
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.orbitFullDetailApplied = false;
    this.firstPersonFullDetailApplied = false;
    if (this.onLandscapeUpdated) this.onLandscapeUpdated();
  }

  public getItemGroup(id: string): THREE.Group | undefined {
    return this.itemGroups.get(id);
  }

  // Tahap 2: 3-Zone Spatial LOD tracking for Landscape
  public itemZones: Map<string, 0 | 1 | 2> = new Map();

  /**
   * Sets all landscape objects to 100% full exterior detail for Orbit and Drone modes (Tahap 1.1).
   * Ensures trees, canopies, and details never pop or disappear at any distance in Orbit.
   */
  public setOrbitFullDetailMode(): void {
    if (this.orbitFullDetailApplied) return;
    for (const [id] of this.items.entries()) {
      const grp = this.itemGroups.get(id);
      if (!grp) continue;
      grp.visible = true;
      grp.userData.currentZone = 0;
      this.itemZones.set(id, 0);
      grp.traverse((child) => {
        if (child.userData?._batchedIntoLandscape) return;
        child.visible = true;
      });
    }
    this.orbitFullDetailApplied = true;
    this.firstPersonFullDetailApplied = true;
  }

  /**
   * Computes LOD zone with dual hysteresis for landscape objects:
   * - Zone 0 (near): enter < 24m, exit > 27m
   * - Zone 1 (mid): 27m to 65m (exit to Z2 > 68m, return to Z0 < 24m)
   * - Zone 2 (far): > 65m (return to Z1 < 62m, return to Z0 < 24m)
   */
  public computeLODZoneWithHysteresis(currentZone: 0 | 1 | 2, dist: number): 0 | 1 | 2 {
    if (currentZone === 0) {
      if (dist > 27.0) {
        return dist > 68.0 ? 2 : 1;
      }
      return 0;
    } else if (currentZone === 1) {
      if (dist < 24.0) return 0;
      if (dist > 68.0) return 2;
      return 1;
    } else { // currentZone === 2
      if (dist < 24.0) return 0;
      if (dist < 62.0) return 1;
      return 2;
    }
  }

  /**
   * Updates spatial LOD across all landscape items:
   * - Disabled in Orbit, Drone, AND First-Person mode: renders 100% full tree foliage, petals, canopies, and landscape props stably at any distance.
   */
  public updateSpatialLOD(
    _cameraPosition: THREE.Vector3,
    _currentIndoorBuildingId: string | null = null,
    _hostBuildingPos: THREE.Vector3 | null = null,
    cameraMode: string = 'first_person'
  ): void {
    if (cameraMode !== 'first_person') {
      this.setOrbitFullDetailMode();
      return;
    }
    if (this.firstPersonFullDetailApplied) return;

    for (const [id] of this.items.entries()) {
      const grp = this.itemGroups.get(id);
      if (!grp) continue;

      this.itemZones.set(id, 0);
      grp.userData.currentZone = 0;
      grp.visible = true;
      grp.traverse((child) => {
        if (child.userData?._batchedIntoLandscape) return;
        child.visible = true;
      });
    }
    this.firstPersonFullDetailApplied = true;
    this.orbitFullDetailApplied = true;
  }

  /**
   * Post-Grading Elevation Sync & Road Asphalt Collision Eviction:
   * Re-snaps all landscape items/trees to current terrain surface elevation (`terrain.getHeightAt`),
   * and shifts any prop/tree intruding into road asphalt (`dist < halfRoadWidth - 0.3m`)
   * outward onto the sidewalk verge (`halfRoadWidth + 1.2m`) at sidewalk height (`roadY + curbHeight`).
   */
  public resnapAllPropsToTerrain(
    terrain?: Terrain | null,
    roadManager?: RoadManager | null
  ): { resnappedCount: number; relocatedCount: number } {
    if (!terrain || typeof terrain.getHeightAt !== 'function' || this.items.size === 0) {
      return { resnappedCount: 0, relocatedCount: 0 };
    }
    const hadLandscapeBatches = this.staticLandscapeBatches.length > 0;
    if (hadLandscapeBatches) {
      this.restoreStaticLandscapeSourceMeshes();
      this.staticLandscapeBatchDirty = true;
    }

    let resnappedCount = 0;
    let relocatedCount = 0;
    const itemsSnapshot = Array.from(this.items.values());
    const pt2D = new THREE.Vector2();

    const isBeyondRoadDeadEnd = (
      rm: RoadManager,
      edge: any,
      t: number,
      px: number,
      pz: number
    ): boolean => {
      if (!edge?.controlPoints || edge.controlPoints.length < 2) return false;
      if (t <= 0.01) {
        const sNode = rm.graph.nodes.get(edge.startNodeId);
        if (sNode && sNode.connectedEdgeIds.length <= 1) {
          const p1 = rm.graph.sampleBezier(edge.controlPoints, 0);
          const p2 = rm.graph.sampleBezier(edge.controlPoints, 0.05);
          if ((px - p1.x) * (p2.x - p1.x) + (pz - p1.z) * (p2.z - p1.z) < 0) {
            return true;
          }
        }
      } else if (t >= 0.99) {
        const eNode = rm.graph.nodes.get(edge.endNodeId);
        if (eNode && eNode.connectedEdgeIds.length <= 1) {
          const p1 = rm.graph.sampleBezier(edge.controlPoints, 0.95);
          const p2 = rm.graph.sampleBezier(edge.controlPoints, 1.0);
          if ((px - p2.x) * (p2.x - p1.x) + (pz - p2.z) * (p2.z - p1.z) > 0) {
            return true;
          }
        }
      }
      return false;
    };

    const resolveDesignTerrainY = (px: number, pz: number): number => {
      if (typeof (terrain as any).getDesignSurfaceHeightAt === 'function') {
        return Math.max((terrain as any).getDesignSurfaceHeightAt(px, pz), terrain.getHeightAt(px, pz));
      }
      return terrain.getHeightAt(px, pz);
    };

    for (const item of itemsSnapshot) {
      if (item.type === 'river_segment' || item.type === 'retention_pond') {
        continue;
      }

      const tStrInit = String(item.type || '');
      const isTreeInit = tStrInit.includes('tree') || tStrInit.includes('palm') || tStrInit.includes('pine');
      let nx = item.position.x;
      let nz = item.position.z;
      let ny = isTreeInit ? terrain.getHeightAt(nx, nz) : resolveDesignTerrainY(nx, nz);

      if (item.type === 'bridge_green_pedestrian') {
        ny = Math.max(0.4, terrain.getHeightAt(nx, nz));
      } else if (item.type === 'waterfront_wood_deck') {
        ny = Math.max(0.2, terrain.getHeightAt(nx, nz));
      } else if (
        roadManager &&
        typeof roadManager.getNearestRoadSample === 'function' &&
        item.type !== 'flora_lotus_water' &&
        item.type !== 'bioswale_channel'
      ) {
        // Check road edges, junctions & cul-de-sacs (up to 3 passes handle corners & perpendicular crossings)
        for (let pass = 0; pass < 3; pass++) {
          const surfaceInfo =
            typeof roadManager.getRoadSurfaceInfoAt === 'function'
              ? roadManager.getRoadSurfaceInfoAt(nx, nz)
              : null;

          if (
            surfaceInfo &&
            (surfaceInfo.inJunction || surfaceInfo.inCulDeSacAsphalt || surfaceInfo.inCulDeSacIsland) &&
            surfaceInfo.nodePushCenter &&
            surfaceInfo.nodePushRadius
          ) {
            let rx = nx - surfaceInfo.nodePushCenter.x;
            let rz = nz - surfaceInfo.nodePushCenter.y;
            const rLen = Math.hypot(rx, rz);
            if (rLen < 1e-4) {
              rx = 1;
              rz = 0;
            } else {
              rx /= rLen;
              rz /= rLen;
            }
            nx = surfaceInfo.nodePushCenter.x + rx * surfaceInfo.nodePushRadius;
            nz = surfaceInfo.nodePushCenter.y + rz * surfaceInfo.nodePushRadius;
            ny = Math.max(resolveDesignTerrainY(nx, nz), surfaceInfo.sidewalkY);
            relocatedCount++;
            continue;
          }

          pt2D.set(nx, nz);
          const sample = surfaceInfo?.sample ?? roadManager.getNearestRoadSample(pt2D);
          if (!sample) break;

          const profile = { ...ROAD_PROFILES[sample.edge.type], ...sample.edge.customProfile };
          const halfRoadWidth = sample.asphaltHalfWidth ?? ((profile.width || 8.0) * 0.5);
          const swWidth = profile.sidewalkWidth ?? 0;
          const curbHeight = profile.curbHeight ?? 0.16;
          const curbStep = surfaceInfo?.curbStep ?? Math.max(0.10, curbHeight - 0.06);
          const designClosestY = resolveDesignTerrainY(sample.closestPoint.x, sample.closestPoint.y);
          const roadBaseSurfaceY = surfaceInfo?.asphaltY ?? (designClosestY + 0.10);
          const sidewalkSurfaceY = surfaceInfo?.sidewalkY ?? (roadBaseSurfaceY + curbStep);
          const beyondDeadEnd = isBeyondRoadDeadEnd(roadManager, sample.edge, sample.t, nx, nz);

          if (!beyondDeadEnd && sample.distance < halfRoadWidth - 0.3) {
            let dirX = sample.normal.x;
            let dirZ = sample.normal.y;
            const len = Math.hypot(dirX, dirZ);
            if (len < 1e-4) {
              dirX = 1;
              dirZ = 0;
            } else {
              dirX /= len;
              dirZ /= len;
            }
            const targetOffset = halfRoadWidth + 1.2;
            nx = sample.closestPoint.x + dirX * targetOffset;
            nz = sample.closestPoint.y + dirZ * targetOffset;
            const pushedTerrainY = resolveDesignTerrainY(nx, nz);
            const landedOnSidewalk = swWidth > 0 && targetOffset <= sample.corridorHalfWidth + 0.2;
            ny = landedOnSidewalk ? Math.max(pushedTerrainY, sidewalkSurfaceY) : pushedTerrainY;
            relocatedCount++;
          } else {
            if (!beyondDeadEnd && swWidth > 0 && sample.distance <= sample.corridorHalfWidth + 0.05) {
              ny = Math.max(isTreeInit ? terrain.getHeightAt(nx, nz) : resolveDesignTerrainY(nx, nz), sidewalkSurfaceY);
            } else {
              ny = isTreeInit ? terrain.getHeightAt(nx, nz) : resolveDesignTerrainY(nx, nz);
            }
            break;
          }
        }
      }

      const tStr = String(item.type || '');
      const isTreeItem = tStr.includes('tree') || tStr.includes('palm') || tStr.includes('pine');

      // Prune underwater trees/shrubs on coastal, lake, or river presets (NEVER prune dry flat mainland land at y = 0!)
      if (
        isTreeItem &&
        item.type !== 'flora_lotus_water' &&
        item.type !== 'bioswale_channel'
      ) {
        // Use pre-recess design ground height so flat mainland roadbeds (-0.36m trench) are NEVER mistaken for underwater!
        const rawElev = resolveDesignTerrainY(nx, nz);
        const isCoastalPreset =
          terrain.activeGeographicPreset === 'coastal_beach' ||
          terrain.activeGeographicPreset === 'island' ||
          terrain.activeGeographicPreset === 'archipelago' ||
          terrain.activeGeographicPreset === 'caldera_lake';
        const submergedThreshold = isCoastalPreset ? 0.20 : -0.15;
        const inLake =
          typeof (terrain as any).isPointInLakeWater === 'function' &&
          (terrain as any).isPointInLakeWater(nx, nz, 0.6);
        const activeRivMgr =
          (terrain as any).riverManager ?? (this.scene?.userData?._activeRiverManager as any) ?? null;
        const inRiver =
          activeRivMgr && typeof activeRivMgr.isPointInRiver === 'function' && activeRivMgr.isPointInRiver(nx, nz);
        if (rawElev < submergedThreshold || inLake || inRiver) {
          this.removeItem(item.id);
          relocatedCount++;
          continue;
        }

        // Enforce full oriented canopy clearance (>= canopyRadius + 0.85m) from every building wall
        // for unowned scattered / auto-biome trees so canopies NEVER penetrate Floor 1 / Floor 2 interior rooms!
        const activeBldMgr =
          (terrain as any).buildingManager ?? (this.scene?.userData?._activeBuildingManager as BuildingManager) ?? null;
        if (!item.lotId && activeBldMgr?.buildings) {
          const canopyPad = Math.max(3.8, (item.radius || 3.0) + 0.85);
          let penetratesBuilding = false;
          for (const bld of activeBldMgr.buildings.values()) {
            if (!bld?.position) continue;
            const dxB = nx - bld.position.x;
            const dzB = nz - bld.position.z;
            const rot = bld.rotationY || 0;
            const cosR = Math.cos(rot);
            const sinR = Math.sin(rot);
            const lx = dxB * cosR - dzB * sinR;
            const lz = dxB * sinR + dzB * cosR;
            const hw = (bld.width || 10) * 0.5 + canopyPad;
            const hl = (bld.length || 10) * 0.5 + canopyPad;
            if (Math.abs(lx) <= hw && Math.abs(lz) <= hl) {
              penetratesBuilding = true;
              break;
            }
          }
          if (penetratesBuilding) {
            this.removeItem(item.id);
            relocatedCount++;
            continue;
          }
        }
      }

      if (
        roadManager?.propBatcher &&
        isTreeItem
      ) {
        const evictedTreeIds = roadManager.propBatcher.removeInstancesInBucketNear2D(
          'road_trees',
          nx,
          nz,
          7.0
        );
        for (let ei = 0; ei < evictedTreeIds.length; ei++) {
          const planterId = evictedTreeIds[ei].replace(':tree:', ':planter:');
          roadManager.propBatcher.removeInstance(planterId);
        }
        roadManager.propBatcher.removeInstancesInBucketNear2D('road_planters', nx, nz, 7.0);
      }

      const dx = Math.abs(nx - item.position.x);
      const dy = Math.abs(ny - item.position.y);
      const dz = Math.abs(nz - item.position.z);
      if (dx > 1e-4 || dy > 1e-4 || dz > 1e-4) {
        item.position.set(nx, ny, nz);
        const group = this.itemGroups.get(item.id);
        if (group) {
          group.position.copy(item.position);
          group.userData._cachedBoundingSphere = undefined;
          group.updateMatrix();
          group.updateMatrixWorld(true);
          if (group.userData?.isInstancedProxy) {
            this.instancedBatcher.updateInstanceMatrix(item.id, group.matrix);
          }
        } else if (this.instancedBatcher.hasInstance(item.id)) {
          this.instancedBatcher.updateInstancePosition(item.id, item.position);
        }
        resnappedCount++;
      }
    }

    if (resnappedCount > 0) {
      this.masterGroup.userData._cachedBoundingSphere = undefined;
      if (this.onLandscapeUpdated) {
        this.onLandscapeUpdated();
      }
    }

    return { resnappedCount, relocatedCount };
  }

  /**
   * Auto-Biome Flora Spawner (Tahap 2):
   * Automatically populates coastal sandy beaches with leaning Coconut Palms (`tree_coconut_palm`),
   * lowland plains with sparse tropical shade trees (`tree_rain`, `tree_tabebuia`),
   * and mountain slopes with Highland Pines (`tree_highland_pine`), while strictly excluding
   * water (`y < 0.25m`), steep cliffs (`slope > 34 deg`), road corridors (`dist < halfRoadWidth + 2.2m`),
   * and developed building/lot footprints.
   */
  public populateBiomeFloraInRegion(
    terrain: Terrain,
    roadManager?: RoadManager | null,
    buildingManager?: BuildingManager | null,
    bounds?: {
      minX?: number;
      maxX?: number;
      minZ?: number;
      maxZ?: number;
      clearExistingUnprotected?: boolean;
      animateGrowth?: boolean;
    }
  ): {
    coconutPalmsPlanted: number;
    lowlandTreesPlanted: number;
    highlandPinesPlanted: number;
    totalPlanted: number;
  } {
    if (!terrain || typeof terrain.getHeightAt !== 'function') {
      return { coconutPalmsPlanted: 0, lowlandTreesPlanted: 0, highlandPinesPlanted: 0, totalPlanted: 0 };
    }

    const activeRoadMgr: RoadManager | null =
      roadManager ?? (this.scene?.userData?._activeRoadManager as RoadManager) ?? null;
    const activeBldMgr: BuildingManager | null =
      buildingManager ?? (this.scene?.userData?._activeBuildingManager as BuildingManager) ?? null;

    const half = (terrain.size || 400) * 0.5;
    const minX = Math.max(-half + 3, bounds?.minX ?? -half + 5);
    const maxX = Math.min(half - 3, bounds?.maxX ?? half - 5);
    const minZ = Math.max(-half + 3, bounds?.minZ ?? -half + 5);
    const maxZ = Math.min(half - 3, bounds?.maxZ ?? half - 5);

    if (minX >= maxX || minZ >= maxZ) {
      return { coconutPalmsPlanted: 0, lowlandTreesPlanted: 0, highlandPinesPlanted: 0, totalPlanted: 0 };
    }

    const getSlopeAndGrad = (x: number, z: number): { gradX: number; gradZ: number; slopeDeg: number } => {
      if (typeof (terrain as any).getSlopeAndGradientAt === 'function') {
        return (terrain as any).getSlopeAndGradientAt(x, z);
      }
      const eps = 1.5;
      const hx1 = terrain.getHeightAt(Math.min(half, x + eps), z);
      const hx0 = terrain.getHeightAt(Math.max(-half, x - eps), z);
      const hz1 = terrain.getHeightAt(x, Math.min(half, z + eps));
      const hz0 = terrain.getHeightAt(x, Math.max(-half, z - eps));
      const gradX = (hx1 - hx0) / (2 * eps);
      const gradZ = (hz1 - hz0) / (2 * eps);
      const slopeDeg = THREE.MathUtils.radToDeg(Math.atan(Math.hypot(gradX, gradZ)));
      return { gradX, gradZ, slopeDeg };
    };

    const isForbiddenRoadOrBuilding = (x: number, z: number): boolean => {
      if (activeRoadMgr) {
        if (typeof activeRoadMgr.getRoadSurfaceInfoAt === 'function') {
          const info = activeRoadMgr.getRoadSurfaceInfoAt(x, z);
          if (info && (info.inJunction || info.inCulDeSacAsphalt || info.inCulDeSacIsland)) {
            return true;
          }
        }
        if (typeof activeRoadMgr.getNearestRoadSample === 'function') {
          const sample = activeRoadMgr.getNearestRoadSample(new THREE.Vector2(x, z));
          if (sample) {
            const halfW = sample.asphaltHalfWidth ?? 4.0;
            if (sample.distance < halfW + 2.2) {
              return true;
            }
          }
        }
        if (activeRoadMgr.graph?.edges) {
          for (const edge of activeRoadMgr.graph.edges.values()) {
            const prof = ROAD_PROFILES[edge.type] || { width: 8.0 };
            const halfW = (edge.customProfile?.width ?? prof.width ?? 8.0) * 0.5;
            const pts = edge.controlPoints;
            if (!pts || pts.length < 2) continue;
            for (let i = 0; i < pts.length - 1; i++) {
              const ax = pts[i].x, az = pts[i].z;
              const bx = pts[i + 1].x, bz = pts[i + 1].z;
              const dx = bx - ax, dz = bz - az;
              const l2 = dx * dx + dz * dz;
              const t = l2 > 1e-6 ? THREE.MathUtils.clamp(((x - ax) * dx + (z - az) * dz) / l2, 0, 1) : 0;
              const dist = Math.hypot(x - (ax + t * dx), z - (az + t * dz));
              if (dist < halfW + 2.2) return true;
            }
          }
        }
      }

      if (activeBldMgr) {
        if (typeof activeBldMgr.getBuildingAtPosition === 'function' && activeBldMgr.getBuildingAtPosition(x, z)) {
          return true;
        }
        if (activeBldMgr.buildings) {
          for (const bld of activeBldMgr.buildings.values()) {
            if (!bld?.position) continue;
            const dx = x - bld.position.x;
            const dz = z - bld.position.z;
            const rot = bld.rotationY || 0;
            const cosR = Math.cos(rot);
            const sinR = Math.sin(rot);
            const lx = dx * cosR - dz * sinR;
            const lz = dx * sinR + dz * cosR;
            // Full canopy radius clearance (>= 4.2m outside oriented building walls) prevents foliage penetrating Floor 2 bedrooms
            const hw = (bld.width || 10) * 0.5 + 4.2;
            const hl = (bld.length || 10) * 0.5 + 4.2;
            if (Math.abs(lx) <= hw && Math.abs(lz) <= hl) {
              return true;
            }
          }
        }
      }

      const activeLotMgr = (terrain as any).lotManager ?? (this.scene?.userData?._activeLotManager as any) ?? null;
      if (activeLotMgr?.lots) {
        for (const lot of activeLotMgr.lots.values()) {
          if (!lot?.position) continue;
          const dx = x - lot.position.x;
          const dz = z - lot.position.z;
          const rot = -(lot.rotationY || 0);
          const cosR = Math.cos(rot);
          const sinR = Math.sin(rot);
          const lx = dx * cosR - dz * sinR;
          const lz = dx * sinR + dz * cosR;
          const hw = (lot.width || 12) * 0.5 + 1.0;
          const hl = (lot.length || 12) * 0.5 + 1.0;
          if (Math.abs(lx) <= hw && Math.abs(lz) <= hl) {
            return true;
          }
        }
      }

      return false;
    };

    // 1. Clean up existing unprotected auto-biome flora in region (or invalid submerged/cliff flora)
    const shouldClearUnprotected = bounds?.clearExistingUnprotected ?? false;
    for (const [id, item] of Array.from(this.items.entries())) {
      const ix = item.position.x;
      const iz = item.position.z;
      if (ix < minX || ix > maxX || iz < minZ || iz > maxZ) continue;
      if (item.lotId) continue;

      const isAuto =
        item.userData?.isAutoBiomeFlora === true ||
        item.id.startsWith('biome_flora_') ||
        item.type === 'tree_coconut_palm' ||
        item.type === 'tree_highland_pine';

      if (!isAuto) continue;

      const iy = terrain.getHeightAt(ix, iz);
      const { slopeDeg } = getSlopeAndGrad(ix, iz);
      const inLake = typeof (terrain as any).isPointInLakeWater === 'function' && (terrain as any).isPointInLakeWater(ix, iz, 1.0);
      if (shouldClearUnprotected || iy < 0.25 || slopeDeg > 34.0 || inLake || isForbiddenRoadOrBuilding(ix, iz)) {
        this.removeItem(id);
      }
    }

    // 1b. Fast C++20/WASM SIMD128 BiomeFloraKernel path (zero heap churn + SpatialHash spacing)
    const core: WasmCoreInstance | null = this.wasmCore ?? ((terrain as any).wasmCore as WasmCoreInstance | null) ?? null;
    const terrainPos = (terrain as any).mesh?.geometry?.attributes?.position as THREE.BufferAttribute | undefined;
    if (
      core &&
      terrainPos &&
      typeof core.exports.flora_populate_region === 'function' &&
      (terrain.segments || 64) <= core.maxTerrainSegments
    ) {
      const ex = core.exports;
      // Ensure terrain heightfield + lake basins are synced into this core arena
      const stride = (terrain.segments || 64) + 1;
      if (terrainPos.count === stride * stride) {
        ex.terrain_configure(terrain.size || 400, terrain.segments || 64);
        const hView = core.f32View(ex.terrain_heights_ptr(), terrainPos.count);
        for (let i = 0; i < terrainPos.count; i++) {
          hView[i] = terrainPos.getY(i);
        }
        ex.terrain_clear_lakes();
        const lakes = (terrain as any).lakeBasins as Array<{ x: number; z: number; radius: number; waterLevelY: number }> | undefined;
        if (Array.isArray(lakes)) {
          for (let l = 0; l < lakes.length; l++) {
            const lk = lakes[l];
            ex.terrain_add_lake(lk.x, lk.z, lk.radius, lk.waterLevelY);
          }
        }
      }

      ex.flora_reset();

      if (activeRoadMgr?.graph) {
        if (activeRoadMgr.graph.edges) {
          for (const edge of activeRoadMgr.graph.edges.values()) {
            const prof = ROAD_PROFILES[edge.type] || { width: 8.0 };
            const halfW = (edge.customProfile?.width ?? prof.width ?? 8.0) * 0.5;
            const pts = edge.controlPoints;
            if (!pts || pts.length < 2) continue;
            for (let i = 0; i < pts.length - 1; i++) {
              ex.flora_add_road_seg(pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z, halfW + 2.2);
            }
          }
        }
        if (activeRoadMgr.graph.nodes) {
          for (const node of activeRoadMgr.graph.nodes.values()) {
            let maxHalfW = 4.0;
            for (const eid of node.connectedEdgeIds || []) {
              const edge = activeRoadMgr.graph.edges.get(eid);
              if (!edge) continue;
              const prof = ROAD_PROFILES[edge.type] || { width: 8.0 };
              const hw = (edge.customProfile?.width ?? prof.width ?? 8.0) * 0.5;
              if (hw > maxHalfW) maxHalfW = hw;
            }
            const isCul = (node.connectedEdgeIds?.length || 0) === 1;
            ex.flora_add_road_circle(node.position.x, node.position.z, isCul ? maxHalfW * 1.45 + 2.2 : maxHalfW + 2.2);
          }
        }
      }

      if (activeBldMgr?.buildings) {
        for (const bld of activeBldMgr.buildings.values()) {
          // Expand OBB by full tree canopy radius (+6.4m total span -> +3.2m extra per side beyond WASM inner pad)
          ex.flora_add_building(
            bld.position.x,
            bld.position.z,
            (bld.width || 10) + 6.4,
            (bld.length || 10) + 6.4,
            bld.rotationY || 0
          );
        }
      }

      const activeLotMgr = (terrain as any).lotManager ?? (this.scene?.userData?._activeLotManager as any) ?? null;
      if (activeLotMgr?.lots) {
        for (const lot of activeLotMgr.lots.values()) {
          if (!lot?.position) continue;
          ex.flora_add_lot(lot.position.x, lot.position.z, lot.width || 12, lot.length || 12, lot.rotationY || 0);
        }
      }

      const rivMgr = (terrain as any).riverManager ?? (this.scene?.userData?._activeRiverManager as any) ?? null;
      if (rivMgr?.segments) {
        for (const seg of rivMgr.segments.values()) {
          const pts = seg.controlPoints;
          if (!pts || pts.length < 2) continue;
          const halfW = (seg.width || 14) * 0.5;
          for (let i = 0; i < pts.length - 1; i++) {
            ex.flora_add_river_seg(pts[i].x, pts[i].z, pts[i + 1].x, pts[i + 1].z, halfW);
          }
        }
      }

      for (const item of this.items.values()) {
        ex.flora_add_existing_tree(item.position.x, item.position.z);
        if (item.type === 'retention_pond') {
          ex.flora_add_lot(item.position.x, item.position.z, (item.width || 16) + 1.0, (item.length || 16) + 1.0, 0);
        } else if (item.type === 'fountain_reflecting_pool') {
          ex.flora_add_road_circle(item.position.x, item.position.z, (item.radius || 4.2) + 1.5);
        } else if (item.type === 'river_segment') {
          ex.flora_add_lot(item.position.x, item.position.z, (item.width || 12) + 1.0, (item.length || 20) + 1.0, 0);
        }
      }

      const totalPlanted = ex.flora_populate_region(minX, maxX, minZ, maxZ);
      const coconutPalmsPlanted = ex.flora_out_palms_count();
      const lowlandTreesPlanted = ex.flora_out_lowland_count();
      const highlandPinesPlanted = ex.flora_out_pines_count();

      if (totalPlanted > 0) {
        const skipAnim = !bounds?.animateGrowth;
        const ox = core.f32View(ex.flora_out_x_ptr(), totalPlanted);
        const oy = core.f32View(ex.flora_out_y_ptr(), totalPlanted);
        const oz = core.f32View(ex.flora_out_z_ptr(), totalPlanted);
        const oRot = core.f32View(ex.flora_out_rot_y_ptr(), totalPlanted);
        const oScale = core.f32View(ex.flora_out_scale_ptr(), totalPlanted);
        const oSpec = core.u8View(ex.flora_out_species_ptr(), totalPlanted);

        for (let i = 0; i < totalPlanted; i++) {
          const spCode = oSpec[i];
          const sc = oScale[i];
          if (isForbiddenRoadOrBuilding(ox[i], oz[i])) continue;
          const groundCheckY = terrain.getHeightAt(ox[i], oz[i]);
          if (groundCheckY < 0.30) continue;
          const posVec = new THREE.Vector3(ox[i], oy[i], oz[i]);
          if (spCode === 0) {
            this.addItem(
              {
                id: `biome_flora_palm_${this.nextId++}`,
                type: 'tree_coconut_palm',
                position: posVec,
                rotationY: oRot[i],
                scale: sc,
                radius: 2.8 * sc,
                userData: { isAutoBiomeFlora: true, biomeZone: 'beach_coast' },
              },
              { skipAnimation: skipAnim }
            );
          } else if (spCode === 1) {
            this.addItem(
              {
                id: `biome_flora_pine_${this.nextId++}`,
                type: 'tree_highland_pine',
                position: posVec,
                rotationY: oRot[i],
                scale: sc,
                radius: 2.4 * sc,
                userData: { isAutoBiomeFlora: true, biomeZone: 'highland_slope' },
              },
              { skipAnimation: skipAnim }
            );
          } else {
            const species: LandscapeType = spCode === 2 ? 'tree_rain' : 'tree_tabebuia';
            const defaultRad = species === 'tree_rain' ? 4.0 : 3.0;
            this.addItem(
              {
                id: `biome_flora_lowland_${this.nextId++}`,
                type: species,
                position: posVec,
                rotationY: oRot[i],
                scale: sc,
                radius: defaultRad * sc,
                userData: { isAutoBiomeFlora: true, biomeZone: 'lowland' },
              },
              { skipAnimation: skipAnim }
            );
          }
        }
      }

      return { coconutPalmsPlanted, lowlandTreesPlanted, highlandPinesPlanted, totalPlanted };
    }

    // 2. Pre-scan region to check if water (y < 0.25m) or sloped highland (6..33 deg) exists in/near region
    let hasWaterNearRegion = false;
    let hasSlopedHighlandInBounds = false;
    const scanStep = 6.0;
    for (let sz = Math.max(-half, minZ - 18); sz <= Math.min(half, maxZ + 18); sz += scanStep) {
      for (let sx = Math.max(-half, minX - 18); sx <= Math.min(half, maxX + 18); sx += scanStep) {
        const sy = terrain.getHeightAt(sx, sz);
        const inLake = typeof (terrain as any).isPointInLakeWater === 'function' && (terrain as any).isPointInLakeWater(sx, sz, 0);
        if (sy < 0.25 || inLake) {
          hasWaterNearRegion = true;
        }
        if (sx >= minX && sx <= maxX && sz >= minZ && sz <= maxZ && sy > 14.0 && sy <= 42.0) {
          const { slopeDeg } = getSlopeAndGrad(sx, sz);
          if (slopeDeg >= 6.0 && slopeDeg <= 33.0) {
            hasSlopedHighlandInBounds = true;
          }
        }
      }
    }

    const findWaterInfo = (x: number, z: number): { dist: number; dirX: number; dirZ: number } => {
      let minDist = Infinity;
      let bestDx = 0;
      let bestDz = 1;
      const checkRadii = [3, 6, 9, 12, 15, 17.5];
      const angleSteps = 12;
      for (const r of checkRadii) {
        for (let a = 0; a < angleSteps; a++) {
          const theta = (a / angleSteps) * Math.PI * 2;
          const wx = x + Math.cos(theta) * r;
          const wz = z + Math.sin(theta) * r;
          if (wx < -half || wx > half || wz < -half || wz > half) continue;
          const wy = terrain.getHeightAt(wx, wz);
          const inLake = typeof (terrain as any).isPointInLakeWater === 'function' && (terrain as any).isPointInLakeWater(wx, wz, 0);
          if (wy < 0.25 || inLake || this.isPositionInWater(wx, wz, 0)) {
            if (r < minDist) {
              minDist = r;
              bestDx = Math.cos(theta);
              bestDz = Math.sin(theta);
            }
          }
        }
        if (minDist < Infinity) break;
      }
      return { dist: minDist, dirX: bestDx, dirZ: bestDz };
    };

    const existingPositions: Array<{ x: number; z: number; type: LandscapeType }> = [];
    for (const item of this.items.values()) {
      existingPositions.push({ x: item.position.x, z: item.position.z, type: item.type });
    }

    const isTooClose = (x: number, z: number, minDist: number): boolean => {
      const minDistSq = minDist * minDist;
      for (let i = 0; i < existingPositions.length; i++) {
        const p = existingPositions[i];
        const dx = x - p.x;
        const dz = z - p.z;
        if (dx * dx + dz * dz < minDistSq) return true;
      }
      return false;
    };

    const hash2D = (x: number, z: number, salt: number = 0): number => {
      const h = Math.sin(x * 12.9898 + z * 78.233 + salt * 37.719) * 43758.5453;
      return h - Math.floor(h);
    };

    let coconutPalmsPlanted = 0;
    let lowlandTreesPlanted = 0;
    let highlandPinesPlanted = 0;
    const step = 4.25;
    const skipAnim = !bounds?.animateGrowth;

    for (let gz = minZ; gz <= maxZ; gz += step) {
      for (let gx = minX; gx <= maxX; gx += step) {
        const jx = (hash2D(gx, gz, 1) - 0.5) * 2.4;
        const jz = (hash2D(gx, gz, 2) - 0.5) * 2.4;
        const x = THREE.MathUtils.clamp(gx + jx, minX, maxX);
        const z = THREE.MathUtils.clamp(gz + jz, minZ, maxZ);

        const y = terrain.getHeightAt(x, z);
        // Strict Exclusion: never plant in water (y < 0.25m) or lakes/rivers
        if (y < 0.25) continue;
        if (typeof (terrain as any).isPointInLakeWater === 'function' && (terrain as any).isPointInLakeWater(x, z, 1.5)) {
          continue;
        }
        if (this.isPositionInWater(x, z, 1.5)) continue;

        const { gradX, gradZ, slopeDeg } = getSlopeAndGrad(x, z);
        // Strict Exclusion: never plant on steep rock cliffs (slope > 34 deg)
        if (slopeDeg > 34.0) continue;

        // Strict Exclusion: never plant inside road corridors or building footprints
        if (isForbiddenRoadOrBuilding(x, z)) continue;

        // Zone A: Coastal Sandy Beach Belt (0.25m <= y <= 1.65m, slope < 20 deg, distToWater < 18m)
        if (y >= 0.25 && y <= 1.65 && slopeDeg < 20.0) {
          if (hasWaterNearRegion) {
            const waterInfo = findWaterInfo(x, z);
            if (waterInfo.dist < 18.0 && !isTooClose(x, z, 8.5)) {
              const gradLen = Math.hypot(gradX, gradZ);
              const rotY =
                gradLen > 1e-4
                  ? Math.atan2(-gradX, -gradZ)
                  : Math.atan2(waterInfo.dirX, waterInfo.dirZ);
              const scale = 0.90 + hash2D(gx, gz, 3) * 0.25;
              const item: LandscapeItem = {
                id: `biome_flora_palm_${this.nextId++}`,
                type: 'tree_coconut_palm',
                position: new THREE.Vector3(x, y, z),
                rotationY: rotY,
                scale,
                radius: 2.8 * scale,
                userData: { isAutoBiomeFlora: true, biomeZone: 'beach_coast' },
              };
              this.addItem(item, { skipAnimation: skipAnim });
              existingPositions.push({ x, z, type: 'tree_coconut_palm' });
              coconutPalmsPlanted++;
            }
          }
          continue;
        }

        // Zone B: Highland Mountain Slope Belt (14.0m < y <= 42.0m, 6 deg <= slope <= 33 deg)
        if (y > 14.0 && y <= 42.0) {
          const validHighlandSlope = hasSlopedHighlandInBounds
            ? slopeDeg >= 6.0 && slopeDeg <= 33.0
            : slopeDeg <= 33.0;
          if (validHighlandSlope && !isTooClose(x, z, 9.5)) {
            const scale = 0.85 + hash2D(gx, gz, 4) * 0.40; // 0.85 to 1.25
            const rotY = hash2D(gx, gz, 5) * Math.PI * 2;
            const item: LandscapeItem = {
              id: `biome_flora_pine_${this.nextId++}`,
              type: 'tree_highland_pine',
              position: new THREE.Vector3(x, y, z),
              rotationY: rotY,
              scale,
              radius: 2.4 * scale,
              userData: { isAutoBiomeFlora: true, biomeZone: 'highland_slope' },
            };
            this.addItem(item, { skipAnimation: skipAnim });
            existingPositions.push({ x, z, type: 'tree_highland_pine' });
            highlandPinesPlanted++;
          }
          continue;
        }

        // Zone C: Lowland Tropical Plain Belt (1.65m < y <= 14.0m, slope < 22 deg) - sparse planting
        if (y > 1.65 && y <= 14.0 && slopeDeg < 22.0) {
          if (hash2D(gx, gz, 6) < 0.18 && !isTooClose(x, z, 22.0)) {
            const species: LandscapeType = hash2D(gx, gz, 7) < 0.5 ? 'tree_rain' : 'tree_tabebuia';
            const scale = 0.90 + hash2D(gx, gz, 8) * 0.25;
            const defaultRad = species === 'tree_rain' ? 4.0 : 3.0;
            const item: LandscapeItem = {
              id: `biome_flora_lowland_${this.nextId++}`,
              type: species,
              position: new THREE.Vector3(x, y, z),
              rotationY: hash2D(gx, gz, 9) * Math.PI * 2,
              scale,
              radius: defaultRad * scale,
              userData: { isAutoBiomeFlora: true, biomeZone: 'lowland' },
            };
            this.addItem(item, { skipAnimation: skipAnim });
            existingPositions.push({ x, z, type: species });
            lowlandTreesPlanted++;
          }
        }
      }
    }

    const totalPlanted = coconutPalmsPlanted + lowlandTreesPlanted + highlandPinesPlanted;
    return { coconutPalmsPlanted, lowlandTreesPlanted, highlandPinesPlanted, totalPlanted };
  }

  public dispose(): void {
    LandscapeManager.activeManagers.delete(this);
    this.restoreStaticLandscapeSourceMeshes();
    this.instancedBatcher.dispose();
    for (const grp of this.itemGroups.values()) {
      constructionAnimator.cancelAnimation(grp);
      if (!grp.userData?.isInstancedProxy) {
        this.disposeGroup(grp);
      }
    }
    for (const proto of this.speciesPrototypes.values()) {
      this.disposeGroup(proto.group);
    }
    this.speciesPrototypes.clear();
    this.items.clear();
    this.itemGroups.clear();
    this.itemZones.clear();
    this.masterGroup.userData._cachedBoundingSphere = undefined;
    this.scene.remove(this.masterGroup);
  }

  public static scatterBiomePoissonViaWasm(params: {
    minX: number;
    maxX: number;
    minZ: number;
    maxZ: number;
    maxTrees?: number;
    seed?: number;
    roads?: ReadonlyArray<{ ax: number; az: number; bx: number; bz: number; halfW: number }>;
    obbs?: ReadonlyArray<{ cx: number; cz: number; halfW: number; halfD: number; yaw: number }>;
  }): {
    x: number;
    y: number;
    z: number;
    yaw: number;
    scale: number;
    species: number;
  }[] | null {
    const inst = WasmCoreBridge.getShared();
    if (!inst || typeof inst.exports.biome_layout_scatter !== 'function') {
      return null;
    }
    const ex = inst.exports;
    ex.biome_layout_reset();
    if (params.roads) {
      for (let i = 0; i < Math.min(512, params.roads.length); i++) {
        const r = params.roads[i];
        ex.biome_layout_add_road(r.ax, r.az, r.bx, r.bz, r.halfW);
      }
    }
    if (params.obbs) {
      for (let i = 0; i < Math.min(512, params.obbs.length); i++) {
        const o = params.obbs[i];
        ex.biome_layout_add_obb(o.cx, o.cz, o.halfW, o.halfD, o.yaw);
      }
    }
    const n = ex.biome_layout_scatter(
      params.minX,
      params.maxX,
      params.minZ,
      params.maxZ,
      params.maxTrees ?? 120,
      params.seed ?? 2026
    );
    const px = inst.f32View(ex.biome_layout_x_ptr(), n);
    const py = inst.f32View(ex.biome_layout_y_ptr(), n);
    const pz = inst.f32View(ex.biome_layout_z_ptr(), n);
    const pyaw = inst.f32View(ex.biome_layout_yaw_ptr(), n);
    const psc = inst.f32View(ex.biome_layout_scale_ptr(), n);
    const psp = inst.i32View(ex.biome_layout_species_ptr(), n);
    const out = [];
    for (let i = 0; i < n; i++) {
      out.push({ x: px[i], y: py[i], z: pz[i], yaw: pyaw[i], scale: psc[i], species: psp[i] });
    }
    return out;
  }

  private overriddenTreeSpecies: Set<string> = new Set();

  /**
   * Optional drop-in Blender 3D (.glb) override hook for tree species.
   * Swaps live `InstancedWorldBatcher` buckets preserving 100% original Blender PBR materials
   * and injects GPU wind shaders on foliage. Restores procedural trees cleanly when reset.
   */
  public async tryApplyBlenderTreeOverrides(): Promise<number> {
    let applied = 0;
    const keys: Array<{ manifestKey: string; speciesKey: string; type: LandscapeType }> = [
      { manifestKey: 'tree_rain', speciesKey: 'tree_rain', type: 'tree_rain' },
      { manifestKey: 'tree_tabebuya_pink', speciesKey: 'tree_tabebuya_pink', type: 'tree_tabebuya_pink' },
      { manifestKey: 'tree_coconut_palm', speciesKey: 'tree_coconut_palm', type: 'tree_coconut_palm' },
      { manifestKey: 'tree_highland_pine', speciesKey: 'tree_highland_pine', type: 'tree_highland_pine' },
    ];
    for (const entry of keys) {
      await blenderAssetManager.loadSlot('trees', entry.manifestKey);
      const customParts = blenderAssetManager.getCalibratedInstancedParts('trees', entry.manifestKey, {
        applyTreeWind: true,
      });
      if (customParts && customParts.length > 0) {
        this.instancedBatcher.replaceSpecies(
          entry.speciesKey,
          customParts.map((p) => ({
            name: `${entry.speciesKey}_glb_${p.name}`,
            geometry: p.geometry,
            material: p.material,
            castShadow: true,
            receiveShadow: true,
            frustumCulled: false,
          }))
        );
        const customClone = blenderAssetManager.buildCalibratedSceneClone('trees', entry.manifestKey);
        if (customClone) {
          const protoGrp = new THREE.Group();
          protoGrp.add(customClone);
          const defaultRadius =
            LandscapeManager.BATCHABLE_TREE_DEFAULTS[entry.type] ?? 3.0;
          this.speciesPrototypes.set(entry.speciesKey, {
            group: protoGrp,
            defaultRadius,
          });
        }
        this.overriddenTreeSpecies.add(entry.speciesKey);
        applied++;
      } else if (this.overriddenTreeSpecies.has(entry.speciesKey)) {
        // Restore procedural prototype cleanly when slot is reset
        this.overriddenTreeSpecies.delete(entry.speciesKey);
        this.speciesPrototypes.delete(entry.speciesKey);
        const restored = this.ensureSpeciesPrototype(entry.type);
        if (restored) {
          const meshes: THREE.Mesh[] = [];
          restored.group.traverse((c) => {
            if ((c as THREE.Mesh).isMesh) meshes.push(c as THREE.Mesh);
          });
          const restoreParts: InstancedPartSpec[] = meshes.slice(0, 2).map((m, idx) => ({
            name: `${entry.speciesKey}_part${idx}_${idx === 0 ? 'trunk' : 'canopy'}`,
            geometry: m.geometry.clone(),
            material: Array.isArray(m.material) ? m.material[0] : m.material,
            castShadow: m.castShadow,
            receiveShadow: m.receiveShadow,
            frustumCulled: false,
          }));
          if (restoreParts.length > 0) {
            this.instancedBatcher.replaceSpecies(entry.speciesKey, restoreParts);
          }
        }
      }
    }
    return applied;
  }

  /**
   * Loads bundled or custom-overridden Blender 4.2 Draco `.glb` Nusantara Hero Landmarks
   * (`tugu_nusantara`, `gapura_nusantara`, `kios_angkringan`, `ornate_street_lamp`) and
   * hot-swaps any placed hero items in-place (preserving procedural PBR fallback when absent).
   */
  public async tryApplyBlenderHeroOverrides(): Promise<number> {
    let loadedSlots = 0;
    const heroEntries = Object.entries(HERO_LANDMARK_SLOTS) as Array<
      [LandscapeType, { slotKey: string; nightColor: number }]
    >;

    for (const [, cfg] of heroEntries) {
      const gltf = await blenderAssetManager.loadSlot('props', cfg.slotKey);
      if (gltf) loadedSlots++;
    }

    // Refresh placed hero landmark groups whenever GLTF instance, calibration, or GLB/procedural mode changes
    let swappedItems = 0;
    for (const [id, item] of this.items.entries()) {
      const cfg = HERO_LANDMARK_SLOTS[item.type];
      if (!cfg) continue;
      const cachedGltf = blenderAssetManager.getCachedSlot('props', cfg.slotKey);
      const hasGlb = cachedGltf !== null;
      const existingGroup = this.itemGroups.get(id);
      const currentlyGlb = Boolean(existingGroup?.userData?.isBlenderHero);
      const cal = blenderAssetManager.getSlotCalibration('props', cfg.slotKey);
      const calSig = `${cal.yawDeg}:${cal.scaleMultiplier.toFixed(3)}:${cal.autoFit ? 1 : 0}`;

      if (existingGroup) {
        if (!hasGlb && !currentlyGlb) continue;
        if (
          hasGlb &&
          currentlyGlb &&
          existingGroup.userData?.blenderHeroSourceGltf === cachedGltf &&
          existingGroup.userData?.blenderHeroCalibrationSig === calSig
        ) {
          continue;
        }
      }

      if (this.staticLandscapeBatches.length > 0) {
        this.restoreStaticLandscapeSourceMeshes();
        this.staticLandscapeBatchDirty = true;
      }

      if (existingGroup) {
        constructionAnimator.cancelAnimation(existingGroup);
        this.masterGroup.remove(existingGroup);
        this.disposeGroup(existingGroup);
      }

      const rebuilt = this.buildMeshForItem(item);
      freezeStaticHierarchy(rebuilt);
      rebuilt.matrixAutoUpdate = false;
      this.masterGroup.add(rebuilt);
      this.itemGroups.set(id, rebuilt);
      if (this.lastNightGlowFactor > 0.001) {
        this.applyNightGlowToGroup(rebuilt, this.lastNightGlowFactor);
      }
      swappedItems++;
    }

    if (swappedItems > 0) {
      this.masterGroup.userData._cachedBoundingSphere = undefined;
    }
    return loadedSlots;
  }
}
