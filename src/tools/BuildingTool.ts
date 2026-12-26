import * as THREE from 'three';
import { BuildingManager } from '../buildings/BuildingManager';
import { PREFAB_CATALOG, BuildingInstance, PrefabPreset } from '../buildings/PrefabTypes';
import { RaycastManager } from '../core/engine/RaycastManager';
import { PrefabMeshBuilder } from '../buildings/PrefabMeshBuilder';
import { proceduralAudio } from '../audio/ProceduralAudio';
import { AddBuildingCommand } from '../core/commands/CityCommands';
import { HumanScaleFigure } from '../buildings/HumanScaleFigure';
import { ZONE_RULES } from '../zones/ZoneTypes';
import { CustomBuildingMeshBuilder } from '../buildings/CustomBuildingMeshBuilder';
import { CustomBuilding, generateFloorsForMassingShape } from '../buildings/CustomBuildingModel';
import type { Engine } from '../core/engine/Engine';
import { showSnackbar } from '../ui/state/useSnackbarStore';
import { AutoFixService } from '../zones/AutoFixService';

export type FacadeAlignmentType =
  | 'front'
  | 'rear'
  | 'centerline_transverse'
  | 'centerline_longitudinal';

export interface FacadeAlignmentResult {
  snappedPosition: THREE.Vector3;
  matched: boolean;
  alignmentType?: FacadeAlignmentType;
  neighborId?: string;
  deltaMeters?: number;
  guideStart?: THREE.Vector3;
  guideEnd?: THREE.Vector3;
}

export class BuildingTool {
  public buildingManager: BuildingManager;
  private raycastManager: RaycastManager;
  private scene: THREE.Scene;
  public engine?: Engine;

  public activePresetKey: string = 'house_36';
  public customBuildingTemplate: Partial<BuildingInstance> | null = null;
  public currentRotation: number = 0; // 0, PI/2, PI, 3PI/2
  public manualRotationOffset: number = 0;
  public isNearRoad: boolean = false;
  public autoRotationAngle: number = 0;
  private lastGsbCompliant: boolean | null = null;
  public isAltPressed: boolean = false;

  private ghostGroup: THREE.Group | null = null;
  private alignmentGuideLine: THREE.Line | null = null;
  private nextBuildingId: number = 1;
  public isPlacementValid: boolean = true;

  // Stretch-to-Fit Lot & Building Massing drag state
  public isDraggingStretch: boolean = false;
  private stretchStartPos: THREE.Vector3 | null = null;
  public stretchedWidthOverride: number | null = null;
  public stretchedApronOverride: number | null = null;
  private lastStretchStepSound: number = 0;
  private suppressNextClick: boolean = false;

  private readonly onWindowKeyChange = (e: KeyboardEvent): void => {
    this.isAltPressed = e.altKey || e.key === 'Alt';
  };

  private readonly onWindowBlur = (): void => {
    this.isAltPressed = false;
  };

  constructor(
    buildingManager: BuildingManager,
    raycastManager: RaycastManager,
    scene: THREE.Scene,
    engine?: Engine
  ) {
    this.buildingManager = buildingManager;
    this.raycastManager = raycastManager;
    this.scene = scene;
    this.engine = engine;

    if (typeof window !== 'undefined') {
      window.addEventListener('keydown', this.onWindowKeyChange);
      window.addEventListener('keyup', this.onWindowKeyChange);
      window.addEventListener('blur', this.onWindowBlur);
    }

    this.rebuildGhost();
  }

  public setAltPressed(pressed: boolean): void {
    this.isAltPressed = pressed;
  }

  /**
   * Detects nearby buildings within 35m and snaps candidatePos onto the closest
   * front facade, rear facade, or centerline plane when perpendicular delta < 0.45m
   * and Alt bypass is not active.
   */
  public computeFacadeAlignment(
    candidatePos: THREE.Vector3,
    width: number,
    length: number,
    rotationY: number,
    altKey: boolean = this.isAltPressed
  ): FacadeAlignmentResult {
    const outPos = candidatePos.clone();
    if (altKey) {
      return { snappedPosition: outPos, matched: false };
    }

    const maxSearchRadius = 35.0;
    const snapThreshold = 0.45;

    const cosA = Math.cos(rotationY || 0);
    const sinA = Math.sin(rotationY || 0);
    const uAx = cosA;
    const uAz = -sinA;
    const vAx = sinA;
    const vAz = cosA;

    let bestScore = Infinity;
    let bestMatch: FacadeAlignmentResult | null = null;

    this.buildingManager.buildings.forEach((neighbor) => {
      const dx = candidatePos.x - neighbor.position.x;
      const dz = candidatePos.z - neighbor.position.z;
      const centerDist = Math.hypot(dx, dz);
      if (centerDist > maxSearchRadius || centerDist < 0.01) return;

      const rotB = neighbor.rotationY || 0;
      const wB = neighbor.width || 6;
      const lB = neighbor.length || 10;

      // Neighbor local axes in Three.js world space (rotation.y = rotB)
      const nFx = Math.sin(rotB);
      const nFz = Math.cos(rotB);
      const tFx = Math.cos(rotB);
      const tFz = -Math.sin(rotB);

      const sN = dx * nFx + dz * nFz;
      const sT = dx * tFx + dz * tFz;

      const halfExtN =
        (width * 0.5) * Math.abs(uAx * nFx + uAz * nFz) +
        (length * 0.5) * Math.abs(vAx * nFx + vAz * nFz);
      const halfExtT =
        (width * 0.5) * Math.abs(uAx * tFx + uAz * tFz) +
        (length * 0.5) * Math.abs(vAx * tFx + vAz * tFz);

      const candidates: Array<{
        type: FacadeAlignmentType;
        delta: number;
        axis: 'N' | 'T';
        planeOffset: number;
      }> = [
        {
          type: 'front',
          delta: (sN + halfExtN) - (lB * 0.5),
          axis: 'N',
          planeOffset: lB * 0.5,
        },
        {
          type: 'rear',
          delta: (sN - halfExtN) - (-lB * 0.5),
          axis: 'N',
          planeOffset: -lB * 0.5,
        },
        {
          type: 'centerline_transverse',
          delta: sN,
          axis: 'N',
          planeOffset: 0,
        },
        {
          type: 'centerline_longitudinal',
          delta: sT,
          axis: 'T',
          planeOffset: 0,
        },
      ];

      for (const c of candidates) {
        const absDelta = Math.abs(c.delta);
        if (absDelta >= snapThreshold) continue;

        // Prioritize smaller perpendicular delta, tie-broken slightly by closer neighbor
        const score = absDelta + centerDist * 0.002;
        if (score >= bestScore) continue;
        bestScore = score;

        const snapped = candidatePos.clone();
        const guideY = Math.max(candidatePos.y, neighbor.position.y) + 0.18;

        let guideStart: THREE.Vector3;
        let guideEnd: THREE.Vector3;

        if (c.axis === 'N') {
          snapped.x -= nFx * c.delta;
          snapped.z -= nFz * c.delta;

          const minT = Math.min(-wB * 0.5, sT - halfExtT) - 2.5;
          const maxT = Math.max(wB * 0.5, sT + halfExtT) + 2.5;
          const baseX = neighbor.position.x + nFx * c.planeOffset;
          const baseZ = neighbor.position.z + nFz * c.planeOffset;

          guideStart = new THREE.Vector3(baseX + tFx * minT, guideY, baseZ + tFz * minT);
          guideEnd = new THREE.Vector3(baseX + tFx * maxT, guideY, baseZ + tFz * maxT);
        } else {
          snapped.x -= tFx * c.delta;
          snapped.z -= tFz * c.delta;

          const minN = Math.min(-lB * 0.5, sN - halfExtN) - 2.5;
          const maxN = Math.max(lB * 0.5, sN + halfExtN) + 2.5;
          const baseX = neighbor.position.x;
          const baseZ = neighbor.position.z;

          guideStart = new THREE.Vector3(baseX + nFx * minN, guideY, baseZ + nFz * minN);
          guideEnd = new THREE.Vector3(baseX + nFx * maxN, guideY, baseZ + nFz * maxN);
        }

        bestMatch = {
          snappedPosition: snapped,
          matched: true,
          alignmentType: c.type,
          neighborId: neighbor.id,
          deltaMeters: absDelta,
          guideStart,
          guideEnd,
        };
      }
    });

    return bestMatch ?? { snappedPosition: outPos, matched: false };
  }

  private showAlignmentGuide(start: THREE.Vector3, end: THREE.Vector3): void {
    if (!this.alignmentGuideLine) {
      const geo = new THREE.BufferGeometry().setFromPoints([start, end]);
      const mat = new THREE.LineDashedMaterial({
        color: 0xfd6e8e,
        dashSize: 0.75,
        gapSize: 0.45,
        transparent: true,
        opacity: 0.95,
        depthTest: false,
      });
      this.alignmentGuideLine = new THREE.Line(geo, mat);
      this.alignmentGuideLine.name = 'FacadeAlignmentGuide';
      this.alignmentGuideLine.renderOrder = 990;
      this.alignmentGuideLine.frustumCulled = false;
      this.alignmentGuideLine.computeLineDistances();
      this.scene.add(this.alignmentGuideLine);
    } else {
      const posAttr = this.alignmentGuideLine.geometry.getAttribute('position') as THREE.BufferAttribute;
      if (posAttr && posAttr.count === 2) {
        posAttr.setXYZ(0, start.x, start.y, start.z);
        posAttr.setXYZ(1, end.x, end.y, end.z);
        posAttr.needsUpdate = true;
      } else {
        this.alignmentGuideLine.geometry.dispose();
        this.alignmentGuideLine.geometry = new THREE.BufferGeometry().setFromPoints([start, end]);
      }
      this.alignmentGuideLine.computeLineDistances();
      this.alignmentGuideLine.visible = true;
    }
  }

  private hideAlignmentGuide(): void {
    if (this.alignmentGuideLine) {
      this.alignmentGuideLine.visible = false;
    }
  }

  private disposeAlignmentGuide(): void {
    if (this.alignmentGuideLine) {
      this.scene.remove(this.alignmentGuideLine);
      this.alignmentGuideLine.geometry.dispose();
      (this.alignmentGuideLine.material as THREE.Material).dispose();
      this.alignmentGuideLine = null;
    }
  }

  public setPreset(key: string): void {
    this.customBuildingTemplate = null;
    if (!PREFAB_CATALOG[key]) return;
    this.activePresetKey = key;
    this.rebuildGhost();
  }

  public setCustomTemplate(template: Partial<BuildingInstance> | null): void {
    this.customBuildingTemplate = template;
    this.rebuildGhost();
  }

  public rotate(): void {
    this.manualRotationOffset = (this.manualRotationOffset + Math.PI * 0.5) % (Math.PI * 2);
    if (this.isNearRoad) {
      this.currentRotation = (this.autoRotationAngle + this.manualRotationOffset) % (Math.PI * 2);
    } else {
      this.currentRotation = this.manualRotationOffset;
    }
    if (this.ghostGroup) {
      this.ghostGroup.rotation.y = this.currentRotation;
    }
  }

  private disposeGhostGroup(): void {
    if (this.ghostGroup) {
      this.ghostGroup.traverse((child) => {
        if ((child as THREE.Mesh).isMesh) {
          const mesh = child as THREE.Mesh;
          mesh.geometry?.dispose();
          if (Array.isArray(mesh.material)) {
            mesh.material.forEach((m) => m.dispose());
          } else {
            mesh.material?.dispose();
          }
        }
      });
      this.scene.remove(this.ghostGroup);
      this.ghostGroup = null;
    }
  }

  private rebuildGhost(): void {
    this.disposeGhostGroup();

    let group: THREE.Group;
    let bWidth = 6;
    let bLength = 10;

    if (this.customBuildingTemplate) {
      const tmpl = this.customBuildingTemplate;
      bWidth = tmpl.width || 10;
      bLength = tmpl.length || 12;
      const flCount = tmpl.floorCount || 2;
      const flH = tmpl.floorHeight || 3.2;

      const customModel: CustomBuilding = {
        id: 'ghost_preview_custom',
        name: tmpl.name || 'Bangunan Kustom',
        position: new THREE.Vector3(0, 0, 0),
        rotationY: this.currentRotation,
        plinthHeight: 0.35,
        floors: tmpl.floors && tmpl.floors.length > 0
          ? tmpl.floors
          : generateFloorsForMassingShape(
              tmpl.massingShape || 'box',
              bWidth,
              bLength,
              flCount,
              flH
            ),
        roof: tmpl.customRoof || {
          type: tmpl.roofType === 'dome' ? 'flat' : (tmpl.roofType as any) || 'hip',
          pitchAngle: 30,
          overhang: tmpl.roofOverhang || 1.2,
          material: (tmpl.roofMaterial || 'clay_tile') as any
        },
        wallMaterial: tmpl.wallMaterial || 'plaster',
        wallColor: tmpl.wallColor || '#f8fafc',
        massingShape: tmpl.massingShape,
        windowStyle: tmpl.windowStyle,
        hasBalcony: tmpl.hasBalcony,
        hasSunLouvers: tmpl.hasSunLouvers,
        hasVerticalGarden: tmpl.hasVerticalGarden,
        hasFrontArcade: tmpl.hasFrontArcade,
        useBasePlinthMaterial: tmpl.useBasePlinthMaterial,
        baseMaterial: tmpl.baseMaterial,
        mullionColor: tmpl.mullionColor,
        hasSkylight: tmpl.hasSkylight,
        hasSolarPV: tmpl.hasSolarPV,
        exposeSteelFrame: tmpl.exposeSteelFrame,
        hasCarportAndTopBalcony: tmpl.hasCarportAndTopBalcony,
        hasVerticalSecondarySkin: tmpl.hasVerticalSecondarySkin
      };

      group = CustomBuildingMeshBuilder.buildCustomBuilding(customModel);
    } else {
      const preset = PREFAB_CATALOG[this.activePresetKey];
      if (!preset) return;
      bWidth = preset.defaultWidth;
      bLength = preset.defaultLength;

      const dummyInstance: BuildingInstance = {
        id: 'ghost_preview',
        presetKey: preset.key,
        name: preset.name,
        category: preset.category,
        position: new THREE.Vector3(0, 0, 0),
        rotationY: this.currentRotation,
        width: preset.defaultWidth,
        length: preset.defaultLength,
        floorCount: preset.defaultFloorCount,
        floorHeight: preset.floorHeight,
        roofType: preset.defaultRoofType,
        roofOverhang: preset.defaultRoofOverhang,
        wallMaterial: preset.defaultWallMaterial,
        wallColor: preset.defaultWallColor,
        roofMaterial: preset.defaultRoofMaterial
      };

      group = PrefabMeshBuilder.buildBuildingGroup(dummyInstance);
    }

    this.updateGhostGroupMaterial(group, true);

    // 1.65m Human Scale Ghost Figure positioned next to entrance
    const humanFigure = new HumanScaleFigure(1.65);
    humanFigure.setPosition(bWidth / 2 + 1.2, 0, -bLength / 2);
    group.add(humanFigure.getObject());

    this.ghostGroup = group;
    this.ghostGroup.name = 'BuildingGhostPreview';
    this.scene.add(this.ghostGroup);
  }

  private updateGhostGroupMaterial(group: THREE.Group, isValid: boolean): void {
    // iOS 27 System Tokens: --good (#34C759) and --bad (#FF3B30)
    const color = isValid ? 0x34c759 : 0xff3b30;
    const opacity = isValid ? 0.55 : 0.70;

    group.traverse((child) => {
      if ((child as THREE.Mesh).isMesh) {
        const mesh = child as THREE.Mesh;
        if ((mesh.material as any)?.userData?.isScaleFigure) {
          return; // Keep 1.65m human silhouette in translucent cyan
        }
        if (!mesh.material || !(mesh.material as THREE.Material).userData?.isGhostMat) {
          mesh.material = new THREE.MeshBasicMaterial({
            color,
            transparent: true,
            opacity,
            depthWrite: false
          });
          mesh.material.userData = { isGhostMat: true };
        } else {
          const mat = mesh.material as THREE.MeshBasicMaterial;
          mat.color.setHex(color);
          mat.opacity = opacity;
        }
      }
    });
  }

  /**
   * Helper to get oriented 2D polygon corners for SAT collision check.
   */
  private getFootprintCorners(center: THREE.Vector3, width: number, length: number, rotation: number, margin = 0.3): THREE.Vector2[] {
    const hw = (width / 2) + margin;
    const hl = (length / 2) + margin;
    const cos = Math.cos(rotation);
    const sin = Math.sin(rotation);
    return [
      new THREE.Vector2(center.x + (-hw * cos - -hl * sin), center.z + (-hw * sin + -hl * cos)),
      new THREE.Vector2(center.x + (hw * cos - -hl * sin),  center.z + (hw * sin + -hl * cos)),
      new THREE.Vector2(center.x + (hw * cos - hl * sin),   center.z + (hw * sin + hl * cos)),
      new THREE.Vector2(center.x + (-hw * cos - hl * sin),  center.z + (-hw * sin + hl * cos))
    ];
  }

  /**
   * Separating Axis Theorem (SAT) collision test between two 2D convex polygons.
   */
  private doPolygonsIntersect(polyA: THREE.Vector2[], polyB: THREE.Vector2[]): boolean {
    const polygons = [polyA, polyB];
    for (let i = 0; i < polygons.length; i++) {
      const polygon = polygons[i];
      for (let i1 = 0; i1 < polygon.length; i1++) {
        const i2 = (i1 + 1) % polygon.length;
        const p1 = polygon[i1];
        const p2 = polygon[i2];
        const normal = new THREE.Vector2(-(p2.y - p1.y), p2.x - p1.x).normalize();

        let minA = Infinity, maxA = -Infinity;
        for (const p of polyA) {
          const dot = p.dot(normal);
          minA = Math.min(minA, dot);
          maxA = Math.max(maxA, dot);
        }

        let minB = Infinity, maxB = -Infinity;
        for (const p of polyB) {
          const dot = p.dot(normal);
          minB = Math.min(minB, dot);
          maxB = Math.max(maxB, dot);
        }

        if (maxA < minB || maxB < minA) {
          return false; // Separating axis found, no collision
        }
      }
    }
    return true; // Overlap on all axes => collision!
  }

  /**
   * Check whether candidate building collides with existing buildings or roads.
   */
  public checkCollision(center: THREE.Vector3, width: number, length: number, rotation: number): boolean {
    // 1. Raycast direct test: is the cursor hovering directly over an existing building?
    const bldHits = this.raycastManager.raycastObjects([this.buildingManager.masterGroup]);
    if (bldHits.length > 0) {
      return true; // Direct cursor hit on building
    }

    const candidateCorners = this.getFootprintCorners(center, width, length, rotation, 0.35);
    const candidateRadius = Math.hypot(width / 2, length / 2);

    // 2. Check collision with all existing buildings in BuildingManager
    for (const bld of this.buildingManager.buildings.values()) {
      const bldRadius = Math.hypot(bld.width / 2, bld.length / 2);
      const dist = new THREE.Vector2(center.x - bld.position.x, center.z - bld.position.z).length();
      if (dist > candidateRadius + bldRadius + 0.5) continue; // Broad phase prune

      const existingCorners = this.getFootprintCorners(bld.position, bld.width, bld.length, bld.rotationY, 0.35);
      if (this.doPolygonsIntersect(candidateCorners, existingCorners)) {
        return true; // Overlaps existing building!
      }
    }

    // 3. Check collision with road graph: is footprint overlapping road corridor or asphalt?
    if (this.engine?.roadManager) {
      const footprint = this.getFootprintCorners(center, width, length, rotation, 0);
      if (this.engine.roadManager.isFootprintOverlappingRoad(footprint, 0.5)) {
        return true; // Overlaps road asphalt or sidewalk corridor!
      }
    }

    // 4. Check collision with water bodies (retention ponds, rivers)
    if (this.engine?.landscapeManager?.isPositionInWater(center.x, center.z, 0.5)) {
      return true;
    }
    if (this.engine?.riverManager?.isPointInRiver(center.x, center.z, 0.5)) {
      return true;
    }
    for (const corner of candidateCorners) {
      if (this.engine?.landscapeManager?.isPositionInWater(corner.x, corner.y, 0.2)) {
        return true;
      }
      if (this.engine?.riverManager?.isPointInRiver(corner.x, corner.y, 0.2)) {
        return true;
      }
    }

    return false;
  }

  public getFootprintGroundElevations(
    center: THREE.Vector3,
    width: number,
    length: number,
    rotation: number
  ): { minY: number; maxY: number; deltaY: number; centerY: number } {
    const terrain = this.engine?.terrain;
    if (!terrain) {
      return { minY: center.y, maxY: center.y, deltaY: 0, centerY: center.y };
    }
    const corners = this.getFootprintCorners(center, width, length, rotation, 0);
    const centerY = terrain.getHeightAt(center.x, center.z);
    let minY = centerY;
    let maxY = centerY;
    for (const corner of corners) {
      const gy = terrain.getHeightAt(corner.x, corner.y); // Note: Vector2.y corresponds to world Z
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }
    return { minY, maxY, deltaY: maxY - minY, centerY };
  }

  public getHighestFootprintGroundY(center: THREE.Vector3, width: number, length: number, rotation: number): number {
    return this.getFootprintGroundElevations(center, width, length, rotation).maxY;
  }

  public handlePointerDown(snappedPos: THREE.Vector3): void {
    this.isDraggingStretch = true;
    this.stretchStartPos = snappedPos.clone();
    this.stretchedWidthOverride = null;
    this.stretchedApronOverride = null;
    this.lastStretchStepSound = 0;
  }

  public handlePointerUp(snappedPos: THREE.Vector3): void {
    if (!this.isDraggingStretch || !this.stretchStartPos) {
      this.isDraggingStretch = false;
      return;
    }
    const dragDist = this.stretchStartPos.distanceTo(snappedPos);
    const startClone = this.stretchStartPos.clone();
    this.isDraggingStretch = false;
    this.stretchStartPos = null;

    if (dragDist >= 1.8 && this.stretchedWidthOverride !== null) {
      const midPos = startClone.clone().lerp(snappedPos, 0.5);
      this.suppressNextClick = true;
      this.handleClick(midPos, this.stretchedWidthOverride, this.stretchedApronOverride ?? undefined);
      this.stretchedWidthOverride = null;
      this.stretchedApronOverride = null;
      if (this.ghostGroup) {
        this.ghostGroup.scale.set(1, 1, 1);
      }
    } else {
      this.stretchedWidthOverride = null;
      this.stretchedApronOverride = null;
      if (this.ghostGroup) {
        this.ghostGroup.scale.set(1, 1, 1);
      }
    }
  }

  public handleClick(
    snappedPos: THREE.Vector3,
    overridePodiumWidth?: number,
    overrideApronDepth?: number,
    staggerDelay?: number
  ): void {
    if (this.suppressNextClick && overridePodiumWidth === undefined) {
      this.suppressNextClick = false;
      return;
    }
    this.suppressNextClick = false;

    let bWidth: number;
    let bLength: number;

    if (this.customBuildingTemplate) {
      bWidth = this.customBuildingTemplate.width || 10;
      bLength = this.customBuildingTemplate.length || 12;
    } else {
      const preset = PREFAB_CATALOG[this.activePresetKey];
      if (!preset) return;
      bWidth = preset.defaultWidth;
      bLength = preset.defaultLength;
    }

    const effectivePodiumWidth = overridePodiumWidth ? Math.max(bWidth, overridePodiumWidth) : undefined;
    const collisionWidth = effectivePodiumWidth ?? bWidth;

    const facadeSnap = this.computeFacadeAlignment(
      snappedPos,
      collisionWidth,
      bLength,
      this.currentRotation,
      this.isAltPressed
    );
    const targetPos = facadeSnap.matched ? facadeSnap.snappedPosition : snappedPos.clone();

    // 1. Check collision with road asphalt / corridor
    if (this.engine?.roadManager) {
      const footprint = this.getFootprintCorners(targetPos, collisionWidth, bLength, this.currentRotation, 0);
      if (this.engine.roadManager.isFootprintOverlappingRoad(footprint, 0.5)) {
        proceduralAudio.playTaptic('boundary');
        showSnackbar({
          variant: 'warning',
          title: 'Lokasi Terhalang Jalan Raya',
          detail: 'Objek tidak boleh berada di atas aspal',
          groupKey: 'collision_road',
        });
        return;
      }
    }

    // Check collision with water bodies
    if (
      this.engine?.landscapeManager?.isPositionInWater(targetPos.x, targetPos.z, 0.5) ||
      this.engine?.riverManager?.isPointInRiver(targetPos.x, targetPos.z, 0.5)
    ) {
      proceduralAudio.playTaptic('boundary');
      showSnackbar({
        variant: 'warning',
        title: 'Lokasi Berada di Atas Air',
        detail: 'Bangunan tidak boleh dibangun di atas badan air atau kolam retensi',
        groupKey: 'collision_water',
      });
      return;
    }

    // 2. Check collision with existing buildings or obstacles
    const isColliding = this.checkCollision(targetPos, bWidth, bLength, this.currentRotation);
    if (isColliding) {
      proceduralAudio.playTaptic('boundary');
      showSnackbar({
        variant: 'warning',
        title: 'Lokasi Tidak Valid',
        detail: 'Menabrak bangunan atau rintangan lain',
        groupKey: 'collision_obstacle',
      });
      return;
    }

    const elevs = this.getFootprintGroundElevations(targetPos, bWidth, bLength, this.currentRotation);
    const highestY = elevs.maxY;
    const skirtDepth = Math.max(1.5, elevs.deltaY + 0.65);
    const placedPos = targetPos.clone();
    const bm = this.engine?.buildingManager || this.buildingManager;
    if (bm?.computeTerraceTargetY && bm?.terrain) {
      const presetInfo = PREFAB_CATALOG[this.activePresetKey];
      const previewBld = {
        id: '__preview__',
        presetKey: this.activePresetKey,
        name: this.customBuildingTemplate?.name || presetInfo?.name || 'Bangunan',
        category: (this.customBuildingTemplate as any)?.category || presetInfo?.category || 'residential',
        position: targetPos,
        rotationY: this.currentRotation,
        width: bWidth,
        length: bLength,
        floorCount: 1,
        floorHeight: presetInfo?.floorHeight || 3.2,
      } as BuildingInstance;
      const bounds = bm.getLotExtendedBounds(previewBld);
      placedPos.y = bm.computeTerraceTargetY(
        targetPos,
        bWidth,
        bLength,
        this.currentRotation,
        bounds
      );
    } else {
      placedPos.y = highestY;
    }

    const id = `bld_${this.nextBuildingId++}`;
    let instance: BuildingInstance;

    if (this.customBuildingTemplate) {
      const tmpl = this.customBuildingTemplate;
      instance = {
        id,
        presetKey: tmpl.presetKey || 'custom_designer',
        isCustom: true,
        name: tmpl.name || 'Bangunan Kustom',
        category: tmpl.category || 'residential',
        position: placedPos,
        rotationY: this.currentRotation,
        width: bWidth,
        length: bLength,
        floorCount: tmpl.floorCount || 2,
        floorHeight: tmpl.floorHeight || 3.2,
        roofType: tmpl.roofType || 'hip',
        roofOverhang: tmpl.roofOverhang || 1.2,
        wallMaterial: tmpl.wallMaterial || 'plaster',
        wallColor: tmpl.wallColor || '#f8fafc',
        roofMaterial: (tmpl.roofMaterial || 'dark_zinc') as any,
        massingShape: tmpl.massingShape,
        windowStyle: tmpl.windowStyle,
        hasBalcony: tmpl.hasBalcony,
        hasSunLouvers: tmpl.hasSunLouvers,
        hasVerticalGarden: tmpl.hasVerticalGarden,
        hasFrontArcade: tmpl.hasFrontArcade,
        useBasePlinthMaterial: tmpl.useBasePlinthMaterial,
        baseMaterial: tmpl.baseMaterial,
        mullionColor: tmpl.mullionColor,
        hasSkylight: tmpl.hasSkylight,
        hasSolarPV: tmpl.hasSolarPV,
        exposeSteelFrame: tmpl.exposeSteelFrame,
        hasCarportAndTopBalcony: tmpl.hasCarportAndTopBalcony,
        hasVerticalSecondarySkin: tmpl.hasVerticalSecondarySkin,
        apronDepth: overrideApronDepth ?? tmpl.apronDepth,
        foundationSkirtDepth: skirtDepth,
        subParts: effectivePodiumWidth
          ? {
              ...(tmpl.subParts || {}),
              podium_base: {
                partWidth: effectivePodiumWidth,
                partDepth: bLength,
                partFloors: (tmpl.floorCount || 2) >= 3 ? 2 : 1
              }
            }
          : tmpl.subParts
      };
    } else {
      const preset = PREFAB_CATALOG[this.activePresetKey];
      if (!preset) return;
      instance = {
        id,
        presetKey: preset.key,
        name: preset.name,
        category: preset.category,
        position: placedPos,
        rotationY: this.currentRotation,
        width: effectivePodiumWidth ? Math.min(effectivePodiumWidth, preset.defaultWidth * 1.45) : preset.defaultWidth,
        length: preset.defaultLength,
        floorCount: preset.defaultFloorCount,
        floorHeight: preset.floorHeight,
        roofType: preset.defaultRoofType,
        roofOverhang: preset.defaultRoofOverhang,
        wallMaterial: preset.defaultWallMaterial,
        wallColor: preset.defaultWallColor,
        roofMaterial: preset.defaultRoofMaterial,
        apronDepth: overrideApronDepth,
        foundationSkirtDepth: skirtDepth,
        subParts: effectivePodiumWidth
          ? {
              podium_base: {
                partWidth: effectivePodiumWidth,
                partDepth: preset.defaultLength * 1.08,
                partFloors: preset.defaultFloorCount >= 3 ? 2 : 1
              }
            }
          : undefined
      };
    }

    // Execute via CommandManager for full Undo/Redo capability (with 18s Realistic Multi-Stage Construction)!
    const buildAnimOpts = {
      staged: true,
      realistic: true,
      ...(staggerDelay !== undefined ? { delay: staggerDelay } : {}),
    };
    if (this.engine) {
      const command = new AddBuildingCommand(this.engine, instance, buildAnimOpts);
      this.engine.commandManager.execute(command);

      // Check if placed building caused regulatory violations on its lot
      const lot = this.engine.lotManager.getLotAtPosition(placedPos.x, placedPos.z);
      if (lot && (lot.violations.length > 0 || lot.metrics.kdbPercent > (ZONE_RULES[lot.zone]?.maxKDB ?? 60))) {
        const violationDetails = lot.violations.join(' • ') || `KDB ${Math.round(lot.metrics.kdbPercent)}% (Maks ${ZONE_RULES[lot.zone]?.maxKDB}%)`;
        showSnackbar({
          variant: 'warning',
          title: 'Peringatan Regulasi Tata Ruang',
          detail: violationDetails,
          action: {
            label: 'Perbaiki Sekarang',
            onClick: () => {
              if (this.engine && lot) {
                const b = this.engine.buildingManager.buildings.get(id);
                if (b) {
                  AutoFixService.applyAutoFix(this.engine, lot, b);
                }
              }
            },
          },
          groupKey: `violation_lot_${lot.id}`,
        });
      }
    } else {
      this.buildingManager.addBuilding(instance, buildAnimOpts);
    }

    proceduralAudio.playTaptic('boundary');
  }

  /**
   * Places a staggered row of buildings with a domino wave delay (index * 0.06s).
   */
  public placeBuildingRow(positions: THREE.Vector3[]): void {
    positions.forEach((pos, index) => {
      this.handleClick(pos, undefined, undefined, index * 0.06);
    });
  }

  public update(): void {
    if (!this.ghostGroup) return;

    if (this.raycastManager.isHoveringGround) {
      const snapped = this.raycastManager.snappedPoint.clone();
      const preset = PREFAB_CATALOG[this.activePresetKey];
      const width = this.customBuildingTemplate ? (this.customBuildingTemplate.width || 10) : (preset ? preset.defaultWidth : 6);
      const length = this.customBuildingTemplate ? (this.customBuildingTemplate.length || 12) : (preset ? preset.defaultLength : 10);

      // 1. Auto-Rotate towards nearest road (Magnetic Street Alignment within 25m)
      if (this.engine?.roadManager) {
        const nearestRoad = this.engine.roadManager.findNearestRoadWithTangent(snapped, 25);
        if (nearestRoad) {
          this.isNearRoad = true;
          // Calculate angle so front facade faces the road
          const toRoadX = nearestRoad.nearestPoint.x - snapped.x;
          const toRoadZ = nearestRoad.nearestPoint.z - snapped.z;
          this.autoRotationAngle = Math.atan2(toRoadX, toRoadZ);
          this.currentRotation = (this.autoRotationAngle + this.manualRotationOffset) % (Math.PI * 2);
        } else {
          this.isNearRoad = false;
          this.currentRotation = this.manualRotationOffset;
        }
      }

      // 2. Stretch-to-Fit preview scaling when dragging along road
      let previewPos = snapped.clone();
      let effectiveW = width;
      if (this.isDraggingStretch && this.stretchStartPos) {
        const dragVec = snapped.clone().sub(this.stretchStartPos);
        const dragLen = Math.hypot(dragVec.x, dragVec.z);
        if (dragLen >= 1.8) {
          effectiveW = Math.min(width * 2.8, Math.max(width, Math.round((width + dragLen) * 2) / 2));
          this.stretchedWidthOverride = effectiveW;
          this.stretchedApronOverride = Math.min(12.0, Math.max(4.5, Number((4.5 + dragLen * 0.22).toFixed(1))));
          previewPos = this.stretchStartPos.clone().lerp(snapped, 0.5);
          this.ghostGroup.scale.set(effectiveW / width, 1, 1);

          const stepM = Math.round(effectiveW);
          if (stepM !== this.lastStretchStepSound) {
            proceduralAudio.playScaleStepSound(stepM);
            this.lastStretchStepSound = stepM;
          }
        } else {
          this.ghostGroup.scale.set(1, 1, 1);
        }
      } else {
        this.ghostGroup.scale.set(1, 1, 1);
      }

      // 2b. Magnetic Facade Alignment Guides within 35m (front, rear, centerline; bypass with Alt)
      const alignResult = this.computeFacadeAlignment(
        previewPos,
        effectiveW,
        length,
        this.currentRotation,
        this.isAltPressed
      );
      if (alignResult.matched && alignResult.guideStart && alignResult.guideEnd) {
        previewPos.x = alignResult.snappedPosition.x;
        previewPos.z = alignResult.snappedPosition.z;
      } else {
        this.hideAlignmentGuide();
      }

      // Adaptive Terrain Plinth: anchor height to highest ground elevation under footprint
      const elevs = this.getFootprintGroundElevations(previewPos, effectiveW, length, this.currentRotation);
      previewPos.y = elevs.maxY;

      if (alignResult.matched && alignResult.guideStart && alignResult.guideEnd) {
        const guideY = Math.max(alignResult.guideStart.y, previewPos.y + 0.18);
        alignResult.guideStart.y = guideY;
        alignResult.guideEnd.y = guideY;
        this.showAlignmentGuide(alignResult.guideStart, alignResult.guideEnd);
      }

      this.ghostGroup.position.copy(previewPos);
      this.ghostGroup.rotation.y = this.currentRotation;
      this.ghostGroup.visible = true;

      // Dynamically adjust ghost foundation skirt to seal downhill slope gap down to minCornerY - 0.50m
      const neededSkirtDepth = Math.max(1.5, elevs.deltaY + 0.65);
      const ghostSkirt = this.ghostGroup.getObjectByName('FoundationSkirt') as THREE.Mesh;
      if (ghostSkirt) {
        ghostSkirt.scale.y = neededSkirtDepth / 1.5;
        ghostSkirt.position.y = -neededSkirtDepth / 2 + 0.15;
      }

      // 3. Collision check
      const isColliding = this.checkCollision(previewPos, effectiveW, length, this.currentRotation);
      const nextValid = !isColliding;
      if (nextValid !== this.isPlacementValid) {
        if (!nextValid) {
          proceduralAudio.playTaptic('boundary');
        }
        this.isPlacementValid = nextValid;
        this.updateGhostGroupMaterial(this.ghostGroup, this.isPlacementValid);
      }

      // 4. Real-time GSB guideline & boundary feedback
      if (this.engine?.lotManager && this.engine.spatialHighlighter) {
        const lot = this.engine.lotManager.getLotAtPosition(previewPos.x, previewPos.z);
        if (lot) {
          const zoneRule = ZONE_RULES[lot.zone];
          const minSide = zoneRule?.minGSBSide ?? 1.5;
          const minFront = zoneRule?.minGSBFront ?? 3.0;
          const minRear = zoneRule?.minGSBRear ?? 2.0;

          const hwSafe = Math.max(0.5, (lot.width - minSide * 2) / 2);
          const hlSafe = Math.max(0.5, (lot.length - minFront - minRear) / 2);
          const offsetZ = (minFront - minRear) / 2;

          const candCorners = this.getFootprintCorners(previewPos, width, length, this.currentRotation, 0);

          let isGsbCompliant = true;
          for (const c of candCorners) {
            const relX = c.x - lot.position.x;
            const relZ = c.y - lot.position.z - offsetZ;

            if (Math.abs(relX) > hwSafe || Math.abs(relZ) > hlSafe) {
              isGsbCompliant = false;
              break;
            }
          }

          if (this.lastGsbCompliant !== isGsbCompliant) {
            if (!isGsbCompliant && this.lastGsbCompliant !== null) {
              proceduralAudio.playTaptic('boundary');
            }
            this.lastGsbCompliant = isGsbCompliant;
          }

          this.engine.spatialHighlighter.showGsbGuideline(lot, isGsbCompliant);
        } else {
          this.engine.spatialHighlighter.hideGsbGuideline();
          this.lastGsbCompliant = null;
        }
      }
    } else {
      this.ghostGroup.visible = false;
      this.hideAlignmentGuide();
      if (this.engine?.spatialHighlighter) {
        this.engine.spatialHighlighter.hideGsbGuideline();
      }
      this.lastGsbCompliant = null;
    }
  }

  public setVisible(visible: boolean): void {
    if (this.ghostGroup) {
      this.ghostGroup.visible = visible;
    }
    if (!visible) {
      this.hideAlignmentGuide();
      if (this.engine?.spatialHighlighter) {
        this.engine.spatialHighlighter.hideGsbGuideline();
      }
    }
  }

  public dispose(): void {
    if (typeof window !== 'undefined') {
      window.removeEventListener('keydown', this.onWindowKeyChange);
      window.removeEventListener('keyup', this.onWindowKeyChange);
      window.removeEventListener('blur', this.onWindowBlur);
    }
    if (this.engine?.spatialHighlighter) {
      this.engine.spatialHighlighter.hideGsbGuideline();
    }
    this.disposeAlignmentGuide();
    this.disposeGhostGroup();
  }
}
