import * as THREE from 'three';
import { Engine } from '../core/engine/Engine';
import { DemolishCommand, DemolishTargetType } from '../core/commands/TerraformCommands';
import { RaycastManager } from '../core/engine/RaycastManager';
import { proceduralAudio } from '../audio/ProceduralAudio';

export class DemolishTool {
  private engine: Engine;
  private raycastManager: RaycastManager;
  private scene: THREE.Scene;

  private hoveredTarget: { type: DemolishTargetType; id: string } | null = null;
  private highlightBox: THREE.Box3Helper;
  private targetBox: THREE.Box3 = new THREE.Box3();

  constructor(engine: Engine, raycastManager: RaycastManager, scene: THREE.Scene) {
    this.engine = engine;
    this.raycastManager = raycastManager;
    this.scene = scene;

    this.highlightBox = new THREE.Box3Helper(this.targetBox, new THREE.Color(0xff3b30));
    this.highlightBox.name = 'DemolishHighlightBox';
    this.highlightBox.visible = false;
    this.scene.add(this.highlightBox);
  }

  public handleClick(): void {
    if (!this.hoveredTarget) return;

    const cmd = new DemolishCommand(this.engine, this.hoveredTarget.type, this.hoveredTarget.id);
    this.engine.commandManager.execute(cmd);

    // Audio & vibration
    proceduralAudio.playTaptic('boundary');
    this.clearHighlight();
  }

  public update(): void {
    // 1. Raycast for potential targets (buildings, roads, landscape, rivers) using spatial/bounding-sphere culling
    // Check buildings first (supports both unbatched building groups and Mega-Batched BatchedMesh chunks!)
    const bldHits = this.raycastManager.raycastObjects([this.engine.buildingManager.masterGroup]);
    if (bldHits.length > 0) {
      const resolvedGrp = this.engine.buildingManager.resolveBuildingGroupFromHit?.(bldHits[0]) ?? null;
      let bldId: string | null = resolvedGrp?.userData?.buildingId
        ? String(resolvedGrp.userData.buildingId)
        : null;
      let highlightObj: THREE.Object3D = resolvedGrp || bldHits[0].object;
      if (!bldId) {
        let curr: THREE.Object3D | null = bldHits[0].object;
        while (curr && curr !== this.engine.buildingManager.masterGroup) {
          if (curr.userData && curr.userData.buildingId) {
            bldId = curr.userData.buildingId;
            highlightObj = curr;
            break;
          }
          curr = curr.parent;
        }
      }
      if (bldId) {
        this.setHoveredTarget('building', bldId, highlightObj);
        return;
      }
    }

    // Check roads (supports both unbatched edge groups and BatchedMesh road batches)
    const roadHits = this.raycastManager.raycastObjects([this.engine.roadManager.masterGroup]);
    if (roadHits.length > 0) {
      const resolved = this.engine.roadManager.resolveRoadHit?.(roadHits[0]);
      if (resolved && resolved.kind === 'edge') {
        this.setHoveredTarget('road', resolved.id, resolved.object);
        return;
      }
      let curr: THREE.Object3D | null = roadHits[0].object;
      let edgeId: string | null = null;
      while (curr && curr !== this.engine.roadManager.masterGroup) {
        if (curr.userData && curr.userData.edgeId) {
          edgeId = curr.userData.edgeId;
          break;
        }
        curr = curr.parent;
      }
      if (edgeId) {
        this.setHoveredTarget('road', edgeId, curr || roadHits[0].object);
        return;
      }
    }

    // Check landscape items (supports both individual groups and GPU-instanced batches)
    const landHits = this.raycastManager.raycastObjects([this.engine.landscapeManager.masterGroup]);
    if (landHits.length > 0) {
      const firstHit = landHits[0];
      const instancedId = this.engine.landscapeManager.resolveHitToItemId?.(firstHit) ?? null;
      if (instancedId) {
        const instBox = this.engine.landscapeManager.getItemBoundingBox?.(instancedId);
        this.hoveredTarget = { type: 'landscape', id: instancedId };
        if (instBox && !instBox.isEmpty()) {
          this.targetBox.copy(instBox);
          this.highlightBox.visible = true;
        } else {
          this.setHoveredTarget('landscape', instancedId, firstHit.object);
        }
        return;
      }

      let curr: THREE.Object3D | null = firstHit.object;
      let itemId: string | null = null;
      while (curr && curr !== this.engine.landscapeManager.masterGroup) {
        if (curr.userData && (curr.userData.itemId || curr.userData.landscapeId)) {
          itemId = curr.userData.itemId || curr.userData.landscapeId;
          break;
        }
        curr = curr.parent;
      }
      if (itemId) {
        this.setHoveredTarget('landscape', itemId, curr || firstHit.object);
        return;
      }
    }

    // Check rivers
    if (this.engine.riverManager) {
      const riverHits = this.raycastManager.raycastObjects([this.engine.riverManager.masterGroup]);
      if (riverHits.length > 0) {
        let curr: THREE.Object3D | null = riverHits[0].object;
        let riverId: string | null = null;
        while (curr && curr !== this.engine.riverManager.masterGroup) {
          if (curr?.name.startsWith('RiverSegment_')) {
            riverId = curr.name.replace('RiverSegment_', '');
            break;
          }
          curr = curr ? curr.parent : null;
        }
        if (riverId) {
          this.setHoveredTarget('river', riverId, curr || riverHits[0].object);
          return;
        }
      }
    }

    this.clearHighlight();
  }

  private setHoveredTarget(type: DemolishTargetType, id: string, object: THREE.Object3D): void {
    this.hoveredTarget = { type, id };
    this.targetBox.setFromObject(object);
    this.highlightBox.visible = true;
  }

  private clearHighlight(): void {
    this.hoveredTarget = null;
    this.highlightBox.visible = false;
  }

  public dispose(): void {
    this.clearHighlight();
    this.scene.remove(this.highlightBox);
  }
}
