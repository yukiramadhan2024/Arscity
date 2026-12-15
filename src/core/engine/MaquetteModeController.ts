import * as THREE from 'three';

export type PresentationMaquetteMode = 'normal' | 'clay_white' | 'balsa_wood';

/**
 * MaquetteModeController
 * Losslessly toggles studio architectural maquette visualization across all world meshes:
 *   - 'clay_white': Matte museum chalk-white finish (#F2F4F7, roughness 0.94, metalness 0.0)
 *   - 'balsa_wood': Matte warm balsa wood model finish (#DFC8A2, roughness 0.92, metalness 0.0)
 *   - 'normal': Restores 100% of original PBR materials untouched
 */
export class MaquetteModeController {
  private scene: THREE.Scene;
  private mode: PresentationMaquetteMode = 'normal';
  private savedMaterials: Map<THREE.Mesh, THREE.Material | THREE.Material[]> = new Map();

  private readonly clayMaterial: THREE.MeshStandardMaterial;
  private readonly clayGroundMaterial: THREE.MeshStandardMaterial;
  private readonly balsaMaterial: THREE.MeshStandardMaterial;
  private readonly balsaGroundMaterial: THREE.MeshStandardMaterial;

  constructor(scene: THREE.Scene) {
    this.scene = scene;
    this.clayMaterial = new THREE.MeshStandardMaterial({
      color: 0xf2f4f7,
      roughness: 0.94,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
    this.clayGroundMaterial = new THREE.MeshStandardMaterial({
      color: 0xe2e8f0,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
    this.balsaMaterial = new THREE.MeshStandardMaterial({
      color: 0xdfc8a2,
      roughness: 0.92,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
    this.balsaGroundMaterial = new THREE.MeshStandardMaterial({
      color: 0xcbb086,
      roughness: 0.95,
      metalness: 0.0,
      envMapIntensity: 0.0,
    });
  }

  public getMode(): PresentationMaquetteMode {
    return this.mode;
  }

  private shouldOverrideMesh(mesh: THREE.Mesh): boolean {
    if (!mesh.isMesh) return false;
    const name = mesh.name || '';
    if (
      name.includes('SkyDome') ||
      name.includes('StarDome') ||
      name.includes('SunDisc') ||
      name.includes('SunPath') ||
      name.includes('Grid') ||
      name.includes('FloodWaterOverlayMesh') ||
      name.includes('RainParticles') ||
      name.includes('UnderlayPlan') ||
      mesh.userData?.isMaquetteExempt
    ) {
      return false;
    }
    return true;
  }

  private isTerrainOrWater(mesh: THREE.Mesh): boolean {
    const name = (mesh.name || '').toLowerCase();
    return (
      name.includes('terrain') ||
      name.includes('water') ||
      name.includes('lake') ||
      name.includes('river') ||
      name.includes('road')
    );
  }

  public setMode(nextMode: PresentationMaquetteMode): void {
    if (this.mode === nextMode) return;
    if (nextMode === 'normal') {
      this.restoreAll();
      this.mode = 'normal';
      return;
    }

    // Save originals if switching directly from normal
    if (this.mode === 'normal') {
      this.savedMaterials.clear();
    }

    const bodyMat = nextMode === 'clay_white' ? this.clayMaterial : this.balsaMaterial;
    const groundMat = nextMode === 'clay_white' ? this.clayGroundMaterial : this.balsaGroundMaterial;

    this.scene.traverse((obj) => {
      if (!(obj as THREE.Mesh).isMesh) return;
      const mesh = obj as THREE.Mesh;
      if (!this.shouldOverrideMesh(mesh)) return;

      if (!this.savedMaterials.has(mesh)) {
        this.savedMaterials.set(mesh, mesh.material);
      }
      mesh.material = this.isTerrainOrWater(mesh) ? groundMat : bodyMat;
    });

    this.mode = nextMode;
  }

  public restoreAll(): void {
    for (const [mesh, origMat] of this.savedMaterials.entries()) {
      mesh.material = origMat;
    }
    this.savedMaterials.clear();
    this.mode = 'normal';
  }

  public dispose(): void {
    this.restoreAll();
    this.clayMaterial.dispose();
    this.clayGroundMaterial.dispose();
    this.balsaMaterial.dispose();
    this.balsaGroundMaterial.dispose();
  }
}
