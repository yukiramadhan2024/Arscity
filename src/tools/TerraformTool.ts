import * as THREE from 'three';
import { Engine } from '../core/engine/Engine';
import { SculptTerrainCommand } from '../core/commands/TerraformCommands';
import { RaycastManager } from '../core/engine/RaycastManager';
import { proceduralAudio } from '../audio/ProceduralAudio';
import type { TerrainSculptMode } from '../world/Terrain';
import { useUIStore } from '../ui/state/useUIStore';

export type TerraformBrushMode = TerrainSculptMode;

export class TerraformTool {
  private engine: Engine;
  private raycastManager: RaycastManager;
  private scene: THREE.Scene;

  public mode: TerraformBrushMode = 'raise';
  public radius: number = 14.0;
  public strength: number = 1.2;
  public autoBiomeFlora: boolean = true;

  private brushIndicator: THREE.LineLoop;
  private isPointerDown: boolean = false;
  private lastActionTime: number = 0;
  private strokeBounds: { minX: number; maxX: number; minZ: number; maxZ: number } | null = null;

  constructor(engine: Engine, raycastManager: RaycastManager, scene: THREE.Scene) {
    this.engine = engine;
    this.raycastManager = raycastManager;
    this.scene = scene;

    // Visual ring for circular brush
    const segments = 32;
    const geom = new THREE.BufferGeometry();
    const positions = new Float32Array((segments + 1) * 3);
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      positions[i * 3] = Math.cos(theta) * this.radius;
      positions[i * 3 + 1] = 0.08;
      positions[i * 3 + 2] = Math.sin(theta) * this.radius;
    }
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));

    const mat = new THREE.LineBasicMaterial({
      color: 0x38bdf8,
      transparent: true,
      opacity: 0.85,
      linewidth: 2,
    });

    this.brushIndicator = new THREE.LineLoop(geom, mat);
    this.brushIndicator.name = 'TerraformBrushIndicator';
    this.brushIndicator.visible = false;
    this.scene.add(this.brushIndicator);
  }

  public setMode(mode: TerraformBrushMode): void {
    this.mode = mode;
    const mat = this.brushIndicator.material as THREE.LineBasicMaterial;
    if (mode === 'river' || mode === 'lake_basin') {
      mat.color.setHex(0x0ea5e9);
    } else if (mode === 'mountain_ridge' || mode === 'raise') {
      mat.color.setHex(0x2d5a40);
    } else if (mode === 'beach_coast' || mode === 'island_raise') {
      mat.color.setHex(0xfc8296);
    } else if (mode === 'lower') {
      mat.color.setHex(0x0284c7);
    } else {
      mat.color.setHex(0xf59e0b);
    }
  }

  public setAutoBiomeFlora(enabled: boolean): void {
    this.autoBiomeFlora = enabled;
  }

  public setRadius(radius: number): void {
    this.radius = Math.max(4, Math.min(48, radius));
    this.rebuildIndicator();
  }

  public setStrength(strength: number): void {
    this.strength = Math.max(0.2, Math.min(5.0, strength));
  }

  private rebuildIndicator(): void {
    const segments = 32;
    const positions = new Float32Array((segments + 1) * 3);
    for (let i = 0; i <= segments; i++) {
      const theta = (i / segments) * Math.PI * 2;
      positions[i * 3] = Math.cos(theta) * this.radius;
      positions[i * 3 + 1] = 0.08;
      positions[i * 3 + 2] = Math.sin(theta) * this.radius;
    }
    this.brushIndicator.geometry.dispose();
    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.brushIndicator.geometry = geom;
  }

  public handlePointerDown(pos: THREE.Vector3): void {
    this.isPointerDown = true;
    this.strokeBounds = null;
    try {
      useUIStore.getState().setIsCanvasDragging(true);
    } catch {}
    this.applyBrush(pos);
  }

  public handlePointerUp(): void {
    const wasDown = this.isPointerDown;
    this.isPointerDown = false;
    try {
      useUIStore.getState().setIsCanvasDragging(false);
    } catch {}

    const bounds = this.strokeBounds;
    this.strokeBounds = null;

    if (
      (wasDown || bounds !== null) &&
      this.autoBiomeFlora &&
      bounds &&
      (this.mode === 'beach_coast' ||
        this.mode === 'island_raise' ||
        this.mode === 'mountain_ridge' ||
        this.mode === 'lake_basin') &&
      this.engine.landscapeManager &&
      this.engine.terrain
    ) {
      this.engine.landscapeManager.populateBiomeFloraInRegion(
        this.engine.terrain,
        this.engine.roadManager,
        this.engine.buildingManager,
        {
          minX: bounds.minX,
          maxX: bounds.maxX,
          minZ: bounds.minZ,
          maxZ: bounds.maxZ,
          clearExistingUnprotected: true,
          animateGrowth: true,
        }
      );
    }
  }

  public applyBrush(pos: THREE.Vector3): void {
    const now = performance.now();
    if (now - this.lastActionTime < 140) return; // throttle continuous drag
    this.lastActionTime = now;

    const pad = this.radius + 8.0;
    if (!this.strokeBounds) {
      this.strokeBounds = {
        minX: pos.x - pad,
        maxX: pos.x + pad,
        minZ: pos.z - pad,
        maxZ: pos.z + pad,
      };
    } else {
      this.strokeBounds.minX = Math.min(this.strokeBounds.minX, pos.x - pad);
      this.strokeBounds.maxX = Math.max(this.strokeBounds.maxX, pos.x + pad);
      this.strokeBounds.minZ = Math.min(this.strokeBounds.minZ, pos.z - pad);
      this.strokeBounds.maxZ = Math.max(this.strokeBounds.maxZ, pos.z + pad);
    }

    const cmd = new SculptTerrainCommand(
      this.engine,
      pos.x,
      pos.z,
      this.radius,
      this.strength,
      this.mode,
      this.mode === 'flatten' ? 0.0 : undefined
    );
    this.engine.commandManager.execute(cmd);
    proceduralAudio.playTaptic('medium');
  }

  public update(): void {
    if (this.raycastManager.isHoveringGround) {
      const p = this.raycastManager.groundPoint;
      const centerGroundY = this.engine.terrain ? this.engine.terrain.getHeightAt(p.x, p.z) : 0;

      const posAttr = this.brushIndicator.geometry.attributes.position as THREE.BufferAttribute;
      if (posAttr) {
        const segments = 32;
        for (let i = 0; i <= segments; i++) {
          const theta = (i / segments) * Math.PI * 2;
          const wx = p.x + Math.cos(theta) * this.radius;
          const wz = p.z + Math.sin(theta) * this.radius;
          const wy = this.engine.terrain ? this.engine.terrain.getHeightAt(wx, wz) : 0;
          posAttr.setY(i, wy - centerGroundY + 0.10);
        }
        posAttr.needsUpdate = true;
      }

      this.brushIndicator.position.set(p.x, centerGroundY, p.z);
      this.brushIndicator.visible = true;

      if (this.isPointerDown) {
        this.applyBrush(p);
      }
    } else {
      this.brushIndicator.visible = false;
    }
  }

  public dispose(): void {
    this.brushIndicator.geometry.dispose();
    (this.brushIndicator.material as THREE.Material).dispose();
    this.scene.remove(this.brushIndicator);
  }
}

export type TerrainBrushMode = TerraformBrushMode;
export const TerrainTool = TerraformTool;
export type TerrainTool = TerraformTool;
