import * as THREE from 'three';
import { BuildingInstance, BuildingSubPartDimensions, BuildingSubPartType } from './PrefabTypes';
import { freezeStaticHierarchy } from '../core/engine/MatrixOptimizer';
import { InteriorLayoutFactory } from './InteriorLayoutFactory';
import { InteriorMeshBuilder } from './InteriorMeshBuilder';
import { BuildingCatalogRegistry, BuildingCatalogItem } from './BuildingCatalogRegistry';
import { TectonicComponents } from './TectonicComponents';
import { RoofEquipmentBuilder } from './builders/RoofEquipmentBuilder';
import type { RoadManager } from '../roads/RoadManager';

import {
  CachedBuildingMeta,
  CachedMeshTemplate,
  InteriorEnvelope,
  addBox as sharedAddBox,
  addCylinder as sharedAddCylinder,
  addStoneReliefBox as sharedAddStoneReliefBox,
  buildFoundationSkirt as sharedBuildFoundationSkirt,
  buildHollowPerimeterShell as sharedBuildHollowPerimeterShell,
  createPlanterBox as sharedCreatePlanterBox,
  createWindowAssembly as sharedCreateWindowAssembly,
  getCacheKey as sharedGetCacheKey,
  getEffectiveSubParts as sharedGetEffectiveSubParts,
  getPrefabMaterial,
  markSubPart as sharedMarkSubPart,
  setActiveBuildTopCeilY
} from './prefab/PrefabShared';
import {
  buildArchedVaultRoof as roofBuildArchedVault,
  buildButterflyRoof as roofBuildButterfly,
  buildModernFlatRoofWithOverhang as roofBuildFlatWithOverhang,
  buildModernGableRoof as roofBuildGable,
  buildModernHipRoof as roofBuildHip,
  buildSawtoothRoof as roofBuildSawtooth,
  buildShedRoof as roofBuildShed
} from './prefab/PrefabRoofHelpers';
import {
  buildArchetypeShellViaWasm as consolidatorBuildArchetypeShellViaWasm,
  buildLOD2MassingGroup as consolidatorBuildLOD2MassingGroup,
  instantiateFromTemplates as consolidatorInstantiateFromTemplates,
  optimizeBuildingGroup as consolidatorOptimizeBuildingGroup,
  partitionAndCustomizeSubParts as consolidatorPartitionAndCustomizeSubParts
} from './prefab/PrefabMeshConsolidator';
import {
  applyWallPaintToGroup as attachmentsApplyWallPaintToGroup,
  attachEntrancePavingPath as attachmentsAttachEntrancePavingPath,
  attachFoundationSkirt as attachmentsAttachFoundationSkirt,
  attachInteractiveDoors as attachmentsAttachInteractiveDoors,
  attachPlacedFurniture as attachmentsAttachPlacedFurniture,
  buildInteriorAndStairwellLayer,
  collectBuildingApertureMeta,
  computeInteriorEnvelope,
  getSharedDoorGlassMat as attachmentsGetSharedDoorGlassMat
} from './prefab/PrefabInteriorAttachments';
import {
  buildGenericModernBuilding as resBuildGenericModernBuilding,
  buildModernApartment as resBuildModernApartment,
  buildModernHouse36 as resBuildModernHouse36,
  buildModernHouse54 as resBuildModernHouse54,
  buildModernVilla2Story as resBuildModernVilla2Story,
  buildNeoVernacularJoglo as resBuildNeoVernacularJoglo
} from './prefab/ResidentialPrefabBuilders';
import {
  buildMieNusantaraRestaurant as comBuildMieNusantaraRestaurant,
  buildModernOfficeTower as comBuildModernOfficeTower,
  buildModernRetail as comBuildModernRetail,
  buildModernShophouse as comBuildModernShophouse,
  buildSkyscraperGrandHotel as comBuildSkyscraperGrandHotel,
  buildSkyscraperGreenApartment as comBuildSkyscraperGreenApartment,
  buildSkyscraperMixedUse as comBuildSkyscraperMixedUse,
  buildSkyscraperOfficeTower as comBuildSkyscraperOfficeTower,
  buildTropicalCafeKopiRasa as comBuildTropicalCafeKopiRasa
} from './prefab/CommercialSkyscraperBuilders';
import {
  buildModernCommunityHall as civicBuildModernCommunityHall,
  buildModernMosque as civicBuildModernMosque,
  buildModernPuskesmas as civicBuildModernPuskesmas,
  buildModernSchool as civicBuildModernSchool
} from './prefab/CivicPrefabBuilders';
import {
  buildArcadeShophouse as archBuildArcadeShophouse,
  buildBurgerDriveThru as archBuildBurgerDriveThru,
  buildCafeContainer as archBuildCafeContainer,
  buildCafeCourtyard as archBuildCafeCourtyard,
  buildCafeGlasshouse as archBuildCafeGlasshouse,
  buildCafeRooftop as archBuildCafeRooftop,
  buildCourtyardBlock as archBuildCourtyardBlock,
  buildGacoanIndustrialHall as archBuildGacoanIndustrialHall,
  buildMallAtrium as archBuildMallAtrium,
  buildMallOpenPlaza as archBuildMallOpenPlaza,
  buildParametricStandardBuilding as archBuildParametricStandardBuilding,
  buildPendopoOpen as archBuildPendopoOpen,
  buildPodiumTower as archBuildPodiumTower,
  buildStiltedHouse as archBuildStiltedHouse,
  buildTransitCanopy as archBuildTransitCanopy
} from './prefab/CommercialArchetypeBuilders';
import {
  buildBridgeGirder as landBuildBridgeGirder,
  buildCathedralChurch as landBuildCathedralChurch,
  buildFlyoverViaduct as landBuildFlyoverViaduct,
  buildKlentengTraditional as landBuildKlentengTraditional,
  buildMonumentObelisk as landBuildMonumentObelisk,
  buildSacredTemple as landBuildSacredTemple,
  buildStadiumArena as landBuildStadiumArena,
  buildSubstationPower as landBuildSubstationPower,
  buildTelecomTower as landBuildTelecomTower,
  buildViharaPagoda as landBuildViharaPagoda,
  buildWaterClarifier as landBuildWaterClarifier
} from './prefab/CivicLandmarkArchetypeBuilders';

export type { CachedMeshTemplate };

/**
 * High-End Modern Architectural Mesh Builder for Arscity (Modular Facade)
 * Crafts articulated volumetric massing, PBR textured surfaces,
 * cantilevered volumes, glass railings, sun louvers, and tropical planters.
 *
 * Delegates implementation cleanly to focused sub-modules under `src/buildings/prefab/`
 * while preserving 100% backwards-compatible static API, caching, and 3D output parity.
 */
export class PrefabMeshBuilder {
  private static materialsCache: Map<string, THREE.Material> = new Map();
  private static geometryCache: Map<string, CachedMeshTemplate[]> = new Map();
  private static geometryMetaCache: Map<string, CachedBuildingMeta> = new Map();

  public static clearCache(): void {
    for (const templates of this.geometryCache.values()) {
      for (const t of templates) {
        t.geometry.dispose();
      }
    }
    this.geometryCache.clear();
    this.geometryMetaCache.clear();
    this.materialsCache.clear();
  }

  public static getEffectiveSubParts(
    bld: Partial<BuildingInstance> & { width?: number; length?: number; floorCount?: number }
  ): Record<BuildingSubPartType, BuildingSubPartDimensions> {
    return sharedGetEffectiveSubParts(bld);
  }

  public static getCacheKey(bld: BuildingInstance): string {
    return sharedGetCacheKey(bld);
  }

  public static getMaterial(type: string, color?: string): THREE.Material {
    return getPrefabMaterial(type, color);
  }

  public static optimizeBuildingGroup(
    group: THREE.Group,
    layer: 'exterior' | 'detail_props' | 'interior' | 'subsurface' | 'lod2_massing' = 'exterior'
  ): CachedMeshTemplate[] {
    return consolidatorOptimizeBuildingGroup(group, layer);
  }

  public static partitionAndCustomizeSubParts(rawExterior: THREE.Group, building: BuildingInstance): void {
    consolidatorPartitionAndCustomizeSubParts(rawExterior, building);
  }

  /**
   * Master Entrypoint: Dispatches to specialized architectural builders
   */
  public static buildBuildingGroup(
    building: BuildingInstance,
    options?: { roadManager?: RoadManager }
  ): THREE.Group {
    const cacheKey = this.getCacheKey(building);
    const group = new THREE.Group();
    group.name = `Building_${building.id}`;
    group.position.copy(building.position);
    group.rotation.y = building.rotationY;
    const itemPre = BuildingCatalogRegistry.getBuilding(building.presetKey);
    const pkLower = (building.presetKey || '').toLowerCase();
    const isOpenWallStructure = Boolean(
      pkLower === 'joglo' ||
      pkLower === 'pendopo_open' ||
      pkLower === 'community_hall' ||
      pkLower === 'gazebo' ||
      pkLower.includes('pendopo') ||
      pkLower.includes('gazebo') ||
      itemPre?.archetype === 'pendopo_open' ||
      building.userData?.isOpenWallStructure ||
      building.userData?.isOpenWall
    );
    group.userData = {
      buildingId: building.id,
      type: 'building',
      ...(isOpenWallStructure ? { isOpenWallStructure: true } : {})
    };

    // Generate interior architectural room layouts (invalidate & rebuild whenever footprint/height/sub-parts/floors change)
    const effSubParts = this.getEffectiveSubParts(building);
    const item = BuildingCatalogRegistry.getBuilding(building.presetKey) ?? itemPre;
    const safeFloorHeight =
      typeof building.floorHeight === 'number' && Number.isFinite(building.floorHeight) && building.floorHeight > 0
        ? building.floorHeight
        : (item?.floorHeight || 3.5);
    const effectiveBuilding: BuildingInstance = {
      ...building,
      floorHeight: safeFloorHeight,
      ...(building.subParts?.main_tower
        ? {
            width: effSubParts.main_tower.partWidth,
            length: effSubParts.main_tower.partDepth,
            floorCount: effSubParts.main_tower.partFloors
          }
        : {})
    };
    const currentFloors = Math.max(1, effectiveBuilding.floorCount || 1);
    const dimsKey = `${effectiveBuilding.presetKey}_${(effectiveBuilding.width || 0).toFixed(2)}_${(effectiveBuilding.length || 0).toFixed(2)}_${safeFloorHeight.toFixed(2)}_${currentFloors}`;
    const existingDimsKey = (building.interiorLayouts?.[0] as any)?._dimsKey;
    if (!building.interiorLayouts || building.interiorLayouts.length !== currentFloors || existingDimsKey !== dimsKey) {
      building.interiorLayouts = InteriorLayoutFactory.getLayoutForBuilding(
        effectiveBuilding.presetKey,
        effectiveBuilding.width,
        effectiveBuilding.length,
        safeFloorHeight,
        currentFloors
      );
      if (building.interiorLayouts.length > 0) {
        (building.interiorLayouts[0] as any)._dimsKey = dimsKey;
      }
    }
    effectiveBuilding.interiorLayouts = building.interiorLayouts;

    // Single-source-of-truth interior envelope & StairwellSpec BEFORE exterior/interior construction
    const interiorEnv = computeInteriorEnvelope(building, effectiveBuilding, item);
    const { width: interiorW, length: interiorL, centerX: interiorCenterX, centerZ: interiorCenterZ, floorBaseY, skipEnclosedInterior } = interiorEnv;

    const sharedStairwellSpec = skipEnclosedInterior
      ? undefined
      : InteriorMeshBuilder.computeStairwellSpec(
          {
            ...effectiveBuilding,
            width: interiorW,
            length: interiorL,
            subParts: undefined,
          },
          floorBaseY,
          interiorCenterX,
          interiorCenterZ
        );
    if (sharedStairwellSpec) {
      effectiveBuilding.stairwellSpec = sharedStairwellSpec;
      building.stairwellSpec = sharedStairwellSpec;
    }

    if (this.geometryCache.has(cacheKey)) {
      const templates = this.geometryCache.get(cacheKey)!;
      const cachedMeta = this.geometryMetaCache.get(cacheKey);
      this.instantiateFromTemplates(group, templates, building);
      const cachedStairZones = skipEnclosedInterior
        ? []
        : InteriorMeshBuilder.computeStairZones(
            {
              ...effectiveBuilding,
              width: interiorW,
              length: interiorL,
              subParts: undefined,
              stairwellSpec: sharedStairwellSpec,
            },
            floorBaseY
          );
      group.userData.stairZones = cachedStairZones;
      group.userData.stairwellSpec = sharedStairwellSpec;
      group.userData.upperFloorWindowCutouts = cachedMeta?.upperFloorWindowCutouts ?? [];
      group.userData.realWindowCutoutsCount = cachedMeta?.realWindowCutoutsCount ?? 0;
      group.userData.windowApertureSpecs = cachedMeta?.windowApertureSpecs ?? [];
      building.userData = building.userData || {};
      building.userData.stairZones = cachedStairZones;
      building.userData.stairwellSpec = sharedStairwellSpec;
      building.userData.upperFloorWindowCutouts = cachedMeta?.upperFloorWindowCutouts ?? [];
      building.userData.windowApertureSpecs = cachedMeta?.windowApertureSpecs ?? [];
      building.stairZones = cachedStairZones;
      this.attachInteractiveDoors(group, effectiveBuilding, cachedMeta, interiorEnv);
      this.attachPlacedFurniture(group, building);
      this.attachEntrancePavingPath(group, building, options);
      this.attachFoundationSkirt(group, building, effSubParts);
      this.applyWallPaintToGroup(group, building);
      this.freezeStaticBuildingMeshes(group);
      return group;
    }

    // 1. Build raw exterior shell & detail props (respecting main_tower sub-part overrides if set)
    const rawExterior = new THREE.Group();
    rawExterior.userData._activeStairwellSpec = sharedStairwellSpec;
    rawExterior.userData._activeBuildingId = building.id;
    setActiveBuildTopCeilY(
      floorBaseY + Math.max(1, effectiveBuilding.floorCount || 1) * (effectiveBuilding.floorHeight || 3.6)
    );
    const rawDetailProps = new THREE.Group();

    switch (effectiveBuilding.presetKey) {
      case 'skyscraper_office_tower':
        comBuildSkyscraperOfficeTower(rawExterior, effectiveBuilding);
        break;
      case 'skyscraper_green_apartment':
        comBuildSkyscraperGreenApartment(rawExterior, effectiveBuilding);
        break;
      case 'skyscraper_grand_hotel':
        comBuildSkyscraperGrandHotel(rawExterior, effectiveBuilding);
        break;
      case 'skyscraper_mixed_use':
        comBuildSkyscraperMixedUse(rawExterior, effectiveBuilding);
        break;
      case 'house_36':
        resBuildModernHouse36(rawExterior, effectiveBuilding);
        break;
      case 'house_54':
      case 'tropis_villa':
        resBuildModernHouse54(rawExterior, effectiveBuilding);
        break;
      case 'house_2fl':
      case 'modern_villa':
      case 'villa_2fl':
        resBuildModernVilla2Story(rawExterior, effectiveBuilding);
        break;
      case 'joglo':
      case 'pendopo_joglo':
        resBuildNeoVernacularJoglo(rawExterior, effectiveBuilding);
        break;
      case 'cafe_minimalis_kaca':
      case 'cafe_kopi_rasa':
      case 'tropical_cafe':
        comBuildTropicalCafeKopiRasa(rawExterior, effectiveBuilding);
        break;
      case 'resto_mie_gacoan':
      case 'resto_mie_nusantara':
      case 'mie_nusantara':
        comBuildMieNusantaraRestaurant(rawExterior, effectiveBuilding);
        break;
      case 'ruko_3fl':
      case 'ruko_2fl':
        comBuildModernShophouse(rawExterior, effectiveBuilding);
        break;
      case 'minimarket':
        comBuildModernRetail(rawExterior, effectiveBuilding);
        break;
      case 'office_tower':
      case 'office_glass_tower':
      case 'office_4fl':
        comBuildModernOfficeTower(rawExterior, effectiveBuilding);
        break;
      case 'apartment':
        resBuildModernApartment(rawExterior, effectiveBuilding);
        break;
      case 'mosque':
        civicBuildModernMosque(rawExterior, effectiveBuilding);
        break;
      case 'school':
        civicBuildModernSchool(rawExterior, effectiveBuilding);
        break;
      case 'puskesmas':
        civicBuildModernPuskesmas(rawExterior, effectiveBuilding);
        break;
      case 'community_hall':
      case 'modern_civic_hall':
        civicBuildModernCommunityHall(rawExterior, effectiveBuilding);
        break;
      default:
        this.buildByArchetype(rawExterior, effectiveBuilding, item);
        break;
    }

    // 1a. Live Facade/Teras Renovation Canopy (Arscity v8.5 Gate 5: Kanopi / Teras Depan)
    if (effectiveBuilding.hasFrontArcade) {
      const canopyW = Math.max(3.0, effectiveBuilding.width * 0.88);
      const canopyDepth = 2.4;
      const canopyPlinthH = effectiveBuilding.plinthHeight ?? 0.35;
      const canopyFlH = effectiveBuilding.floorHeight || 3.4;
      const canopyY = canopyPlinthH + Math.min(3.25, canopyFlH * 0.86);
      const frontZ = effectiveBuilding.length * 0.5;

      const terasGroup = new THREE.Group();
      terasGroup.name = 'RenovationFrontCanopy';

      const canopySlab = TectonicComponents.buildCantileverCanopyWithSoffit(canopyW, canopyDepth, 0.22);
      canopySlab.position.set(0, canopyY, frontZ + canopyDepth * 0.5);
      terasGroup.add(canopySlab);

      const deckMat = this.getMaterial('stone_plinth');
      const colMat = this.getMaterial('frame');
      const deckMesh = new THREE.Mesh(
        new THREE.BoxGeometry(canopyW + 0.3, Math.max(0.18, canopyPlinthH * 0.85), canopyDepth + 0.25),
        deckMat
      );
      deckMesh.name = 'RenovationTerasDeck';
      deckMesh.position.set(0, Math.max(0.09, canopyPlinthH * 0.425), frontZ + canopyDepth * 0.5 + 0.12);
      deckMesh.receiveShadow = true;
      terasGroup.add(deckMesh);

      const colH = Math.max(1.8, canopyY - canopyPlinthH);
      const colSpanX = Math.max(1.3, canopyW * 0.46);
      for (const side of [-1, 1] as const) {
        const col = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.10, colH, 10), colMat);
        col.name = side === -1 ? 'RenovationCanopyPost_Left' : 'RenovationCanopyPost_Right';
        col.position.set(side * colSpanX, canopyPlinthH + colH * 0.5, frontZ + canopyDepth - 0.18);
        col.castShadow = true;
        terasGroup.add(col);
      }

      rawExterior.add(terasGroup);
    }
    setActiveBuildTopCeilY(undefined);

    // 1b. Scatter realistic architectural rooftop equipment into rawDetailProps (flat roofs only)
    const totalFloors = Math.max(1, effectiveBuilding.floorCount || 1);
    const flHeight = effectiveBuilding.floorHeight || 3.8;
    const roofBaseElev = 0.35 + totalFloors * flHeight;
    const resolvedRoofType = effectiveBuilding.roofType || item?.defaultRoofType || item?.roofStyle || 'flat';
    const isFlatRoof = resolvedRoofType === 'flat' || resolvedRoofType === 'flat_parapet';
    const rooftopEquipY = isFlatRoof ? roofBaseElev + 0.262 : roofBaseElev;
    RoofEquipmentBuilder.scatterRooftopEquipment(
      rawDetailProps,
      effectiveBuilding,
      effectiveBuilding.width,
      effectiveBuilding.length,
      rooftopEquipY,
      resolvedRoofType
    );

    // Extract any facade micro-devices from rawExterior into rawDetailProps
    const detailMeshes: THREE.Object3D[] = [];
    rawExterior.traverse((child) => {
      if (child.userData?.isDetailProp) {
        detailMeshes.push(child);
      }
    });
    for (const d of detailMeshes) {
      if (d.parent) d.parent.remove(d);
      rawDetailProps.add(d);
    }

    // Partition rawExterior into modular sub-parts (podium_base, main_tower, side_wing, roof_crown)
    this.partitionAndCustomizeSubParts(rawExterior, building);

    // 2. Build raw interior details (Floors 1..3 room layouts + synchronized StairwellSpec + aesthetic dressing)
    const rawInterior = new THREE.Group();
    buildInteriorAndStairwellLayer(
      group,
      rawInterior,
      rawDetailProps,
      building,
      effectiveBuilding,
      item,
      interiorEnv,
      sharedStairwellSpec,
      isOpenWallStructure,
      totalFloors
    );

    // Aggregate entranceDoorSpec & real punched window cutout telemetry across rawExterior + any nested shell groups
    const builtMeta = collectBuildingApertureMeta(rawExterior);
    group.userData.realWindowCutoutsCount = builtMeta.realWindowCutoutsCount;
    group.userData.upperFloorWindowCutouts = builtMeta.upperFloorWindowCutouts;
    group.userData.windowApertureSpecs = builtMeta.windowApertureSpecs;
    building.userData = building.userData || {};
    building.userData.upperFloorWindowCutouts = builtMeta.upperFloorWindowCutouts;
    building.userData.windowApertureSpecs = builtMeta.windowApertureSpecs;

    // 3. Subsurface foundation group: 0 polygons underground, 0 GPU draw calls
    const rawSubsurface = new THREE.Group();

    // 4. Build raw LOD2 massing shell (12-20 triangles)
    const rawLOD2 = this.buildLOD2MassingGroup(building);

    // Consolidate geometries per layer
    const extTemplates = this.optimizeBuildingGroup(rawExterior, 'exterior');
    const detailTemplates = this.optimizeBuildingGroup(rawDetailProps, 'detail_props');
    const intTemplates = this.optimizeBuildingGroup(rawInterior, 'interior');
    const subTemplates = this.optimizeBuildingGroup(rawSubsurface, 'subsurface');
    const lod2Templates = this.optimizeBuildingGroup(rawLOD2, 'lod2_massing');
    const allTemplates = [
      ...extTemplates,
      ...detailTemplates,
      ...intTemplates,
      ...subTemplates,
      ...lod2Templates
    ];
    this.geometryCache.set(cacheKey, allTemplates);
    this.geometryMetaCache.set(cacheKey, builtMeta);

    this.instantiateFromTemplates(group, allTemplates, building);
    this.attachInteractiveDoors(group, effectiveBuilding, builtMeta, interiorEnv);
    this.attachPlacedFurniture(group, building);
    this.attachEntrancePavingPath(group, building, options);
    this.attachFoundationSkirt(group, effectiveBuilding, effSubParts);
    this.applyWallPaintToGroup(group, building);
    this.freezeStaticBuildingMeshes(group);
    return group;
  }

  public static buildLOD2MassingGroup(building: BuildingInstance): THREE.Group {
    return consolidatorBuildLOD2MassingGroup(building);
  }

  public static freezeStaticBuildingMeshes(group: THREE.Group): void {
    freezeStaticHierarchy(group);
  }

  public static instantiateFromTemplates(
    group: THREE.Group,
    templates: CachedMeshTemplate[],
    building?: Partial<BuildingInstance>
  ): void {
    consolidatorInstantiateFromTemplates(group, templates, building);
  }

  private static getSharedDoorGlassMat(): THREE.MeshPhysicalMaterial {
    return attachmentsGetSharedDoorGlassMat();
  }

  public static attachInteractiveDoors(
    group: THREE.Group,
    building: BuildingInstance,
    meta?: CachedBuildingMeta,
    interiorEnv?: InteriorEnvelope
  ): void {
    attachmentsAttachInteractiveDoors(group, building, meta, interiorEnv);
  }

  public static applyWallPaintToGroup(group: THREE.Group, building: Partial<BuildingInstance>): void {
    attachmentsApplyWallPaintToGroup(group, building);
  }

  public static attachFoundationSkirt(
    group: THREE.Group,
    building: BuildingInstance,
    effSubParts?: Record<BuildingSubPartType, BuildingSubPartDimensions>
  ): THREE.Mesh {
    return attachmentsAttachFoundationSkirt(group, building, effSubParts);
  }

  public static attachEntrancePavingPath(
    group: THREE.Group,
    building: BuildingInstance | any,
    options?: { roadManager?: RoadManager }
  ): void {
    attachmentsAttachEntrancePavingPath(group, building, options);
  }

  public static attachPlacedFurniture(group: THREE.Group, building: BuildingInstance | any): void {
    attachmentsAttachPlacedFurniture(group, building);
  }

  public static buildFoundationSkirt(
    width: number,
    length: number,
    depth: number = 1.5,
    materialName: string = 'concrete'
  ): THREE.Mesh {
    return sharedBuildFoundationSkirt(width, length, depth, materialName);
  }

  public static buildHollowPerimeterShell(
    group: THREE.Group,
    w: number,
    totalH: number,
    l: number,
    baseY: number,
    wallMat: THREE.Material,
    openPortalFront: boolean = true,
    portalW: number = 3.6,
    portalH: number = 3.6,
    floors: number = 1,
    flH: number = 4.2
  ): void {
    sharedBuildHollowPerimeterShell(group, w, totalH, l, baseY, wallMat, openPortalFront, portalW, portalH, floors, flH);
  }

  public static buildArchetypeShellViaWasm(
    archetypeCode: number,
    width: number,
    depth: number,
    floors: number,
    floorH: number,
    materials?: { wall?: THREE.Material; roof?: THREE.Material; accent?: THREE.Material; glass?: THREE.Material }
  ): THREE.Group | null {
    return consolidatorBuildArchetypeShellViaWasm(archetypeCode, width, depth, floors, floorH, materials);
  }

  // ==========================================================================
  // ARCHETYPE DISPATCHER & BACKWARDS-COMPATIBLE PRIVATE DELEGATES
  // ==========================================================================
  private static buildByArchetype(
    group: THREE.Group,
    bld: BuildingInstance,
    item?: BuildingCatalogItem
  ): void {
    const archetype = item?.archetype || 'standard';

    switch (archetype) {
      case 'gacoan_industrial_hall':
        archBuildGacoanIndustrialHall(group, bld, item);
        break;
      case 'burger_drivethru':
        archBuildBurgerDriveThru(group, bld, item);
        break;
      case 'cafe_glasshouse':
        archBuildCafeGlasshouse(group, bld, item);
        break;
      case 'cafe_rooftop':
        archBuildCafeRooftop(group, bld, item);
        break;
      case 'cafe_container':
        archBuildCafeContainer(group, bld, item);
        break;
      case 'cafe_courtyard':
        archBuildCafeCourtyard(group, bld, item);
        break;
      case 'mall_atrium':
        archBuildMallAtrium(group, bld, item);
        break;
      case 'mall_open_plaza':
        archBuildMallOpenPlaza(group, bld, item);
        break;
      case 'courtyard_block':
        archBuildCourtyardBlock(group, bld, item);
        break;
      case 'podium_tower':
        archBuildPodiumTower(group, bld, item);
        break;
      case 'arcade_shophouse':
        archBuildArcadeShophouse(group, bld, item);
        break;
      case 'pendopo_open':
        archBuildPendopoOpen(group, bld, item);
        break;
      case 'stilted_house':
        archBuildStiltedHouse(group, bld, item);
        break;
      case 'transit_canopy':
        archBuildTransitCanopy(group, bld, item);
        break;
      case 'telecom_tower':
        landBuildTelecomTower(group, bld, item);
        break;
      case 'monument_obelisk':
        landBuildMonumentObelisk(group, bld, item);
        break;
      case 'stadium_arena':
        landBuildStadiumArena(group, bld, item);
        break;
      case 'bridge_girder':
        landBuildBridgeGirder(group, bld, item);
        break;
      case 'flyover_viaduct':
        landBuildFlyoverViaduct(group, bld, item);
        break;
      case 'substation_power':
        landBuildSubstationPower(group, bld, item);
        break;
      case 'water_clarifier':
        landBuildWaterClarifier(group, bld, item);
        break;
      case 'sacred_temple':
        landBuildSacredTemple(group, bld, item);
        break;
      case 'cathedral_church':
        landBuildCathedralChurch(group, bld, item);
        break;
      case 'vihara_pagoda':
        landBuildViharaPagoda(group, bld, item);
        break;
      case 'klenteng_traditional':
        landBuildKlentengTraditional(group, bld, item);
        break;
      case 'standard':
      default:
        archBuildParametricStandardBuilding(group, bld, item);
        break;
    }
  }

  // Thin private delegates preserved for reflective test callers (e.g. (PrefabMeshBuilder as any).buildMieNusantaraRestaurant)
  private static buildModernHouse36(group: THREE.Group, bld: BuildingInstance): void { resBuildModernHouse36(group, bld); }
  private static buildModernHouse54(group: THREE.Group, bld: BuildingInstance): void { resBuildModernHouse54(group, bld); }
  private static buildModernVilla2Story(group: THREE.Group, bld: BuildingInstance): void { resBuildModernVilla2Story(group, bld); }
  private static buildNeoVernacularJoglo(group: THREE.Group, bld: BuildingInstance): void { resBuildNeoVernacularJoglo(group, bld); }
  private static buildTropicalCafeKopiRasa(group: THREE.Group, bld: BuildingInstance): void { comBuildTropicalCafeKopiRasa(group, bld); }
  private static buildMieNusantaraRestaurant(group: THREE.Group, bld: BuildingInstance): void { comBuildMieNusantaraRestaurant(group, bld); }
  private static buildModernShophouse(group: THREE.Group, bld: BuildingInstance): void { comBuildModernShophouse(group, bld); }
  private static buildModernRetail(group: THREE.Group, bld: BuildingInstance): void { comBuildModernRetail(group, bld); }
  private static buildModernOfficeTower(group: THREE.Group, bld: BuildingInstance): void { comBuildModernOfficeTower(group, bld); }
  private static buildSkyscraperOfficeTower(group: THREE.Group, bld: BuildingInstance): void { comBuildSkyscraperOfficeTower(group, bld); }
  private static buildSkyscraperGreenApartment(group: THREE.Group, bld: BuildingInstance): void { comBuildSkyscraperGreenApartment(group, bld); }
  private static buildSkyscraperGrandHotel(group: THREE.Group, bld: BuildingInstance): void { comBuildSkyscraperGrandHotel(group, bld); }
  private static buildSkyscraperMixedUse(group: THREE.Group, bld: BuildingInstance): void { comBuildSkyscraperMixedUse(group, bld); }
  private static buildModernApartment(group: THREE.Group, bld: BuildingInstance): void { resBuildModernApartment(group, bld); }
  private static buildModernMosque(group: THREE.Group, bld: BuildingInstance): void { civicBuildModernMosque(group, bld); }
  private static buildModernSchool(group: THREE.Group, bld: BuildingInstance): void { civicBuildModernSchool(group, bld); }
  private static buildModernPuskesmas(group: THREE.Group, bld: BuildingInstance): void { civicBuildModernPuskesmas(group, bld); }
  private static buildModernCommunityHall(group: THREE.Group, bld: BuildingInstance): void { civicBuildModernCommunityHall(group, bld); }
  private static buildGenericModernBuilding(group: THREE.Group, bld: BuildingInstance): void { resBuildGenericModernBuilding(group, bld); }
  private static markSubPart(target: THREE.Object3D, partType: BuildingSubPartType): void { sharedMarkSubPart(target, partType); }
  private static createWindowAssembly(
    group: THREE.Group, w: number, h: number, posX: number, posY: number, posZ: number,
    frameMat: THREE.Material, glassMat: THREE.Material, isFloorToCeiling = false, hasLouvers = false, facing: 'auto' | 'x' | 'z' = 'auto'
  ): void { sharedCreateWindowAssembly(group, w, h, posX, posY, posZ, frameMat, glassMat, isFloorToCeiling, hasLouvers, facing); }
  private static createPlanterBox(group: THREE.Group, w: number, h: number, depth: number, posX: number, posY: number, posZ: number): void {
    sharedCreatePlanterBox(group, w, h, depth, posX, posY, posZ);
  }
  private static buildModernFlatRoofWithOverhang(group: THREE.Group, rw: number, rl: number, baseY: number, fasciaMat: THREE.Material, slabMat: THREE.Material): void {
    roofBuildFlatWithOverhang(group, rw, rl, baseY, fasciaMat, slabMat);
  }
  private static buildModernGableRoof(group: THREE.Group, rw: number, rl: number, baseY: number, roofH: number, roofMat: THREE.Material, skipCeilingSoffit = false): void {
    roofBuildGable(group, rw, rl, baseY, roofH, roofMat, skipCeilingSoffit);
  }
  private static buildModernHipRoof(group: THREE.Group, rw: number, rl: number, baseY: number, roofH: number, roofMat: THREE.Material, skipCeilingSoffit = false): void {
    roofBuildHip(group, rw, rl, baseY, roofH, roofMat, skipCeilingSoffit);
  }
  private static buildShedRoof(group: THREE.Group, rw: number, rl: number, baseY: number, roofH: number, roofMat: THREE.Material): void {
    roofBuildShed(group, rw, rl, baseY, roofH, roofMat);
  }
  private static buildSawtoothRoof(group: THREE.Group, rw: number, rl: number, baseY: number, roofH: number, teethCount = 3, roofMat: THREE.Material, glassMat: THREE.Material): void {
    roofBuildSawtooth(group, rw, rl, baseY, roofH, teethCount, roofMat, glassMat);
  }
  private static buildArchedVaultRoof(group: THREE.Group, rw: number, rl: number, baseY: number, vaultH: number, roofMat: THREE.Material): void {
    roofBuildArchedVault(group, rw, rl, baseY, vaultH, roofMat);
  }
  private static buildButterflyRoof(group: THREE.Group, rw: number, rl: number, baseY: number, roofH: number, roofMat: THREE.Material): void {
    roofBuildButterfly(group, rw, rl, baseY, roofH, roofMat);
  }
  private static addStoneReliefBox(group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, protrusion = 0.032): THREE.Mesh {
    return sharedAddStoneReliefBox(group, w, h, d, x, y, z, mat, protrusion);
  }
  private static addBox(group: THREE.Group, w: number, h: number, d: number, x: number, y: number, z: number, mat: THREE.Material, rotX = 0, rotY = 0, rotZ = 0): THREE.Mesh {
    return sharedAddBox(group, w, h, d, x, y, z, mat, rotX, rotY, rotZ);
  }
  private static addCylinder(group: THREE.Group, rt: number, rb: number, h: number, x: number, y: number, z: number, mat: THREE.Material): THREE.Mesh {
    return sharedAddCylinder(group, rt, rb, h, x, y, z, mat);
  }
}
