import * as THREE from 'three';

/**
 * Tahap 2: Static Matrix Freezing Utility.
 * Traverses a Three.js hierarchy (building, road, tree/landscape group) after creation,
 * relocation, rotation, or resize/stretch, freezing `matrixAutoUpdate = false` and calling
 * `updateMatrix()` on all static nodes.
 *
 * Active animated/dynamic nodes (swinging/sliding doors, active ceiling fans, Ghost Previews,
 * and dynamic furniture containers) retain `matrixAutoUpdate = true`.
 * Finally calls `root.updateMatrixWorld(true)` once.
 */
export function freezeStaticHierarchy(root: THREE.Object3D): number {
  let frozenCount = 0;

  root.traverse((child) => {
    if (child === root) return;

    const name = (child.name || '').toLowerCase();
    const isDynamicSelf = Boolean(
      (child as THREE.Sprite).isSprite ||
      child.userData?.isAnimated ||
      child.userData?.isDynamic ||
      child.userData?.isGhost ||
      child.userData?.isDoor ||
      name.includes('ceilingfanblades') ||
      name.includes('fanblade') ||
      name.includes('dynamicfurnituregroup') ||
      name.includes('ghost')
    );

    // Preserve dynamic updates if any ancestor inside `root` is animated/dynamic
    let p: THREE.Object3D | null = child.parent;
    let hasDynamicAncestor = false;
    while (p && p !== root) {
      if (
        p.userData?.isAnimated ||
        p.userData?.isDynamic ||
        p.userData?.isGhost ||
        p.name === 'DynamicFurnitureGroup'
      ) {
        hasDynamicAncestor = true;
        break;
      }
      p = p.parent;
    }

    if (isDynamicSelf || hasDynamicAncestor) {
      child.matrixAutoUpdate = true;
    } else {
      child.updateMatrix();
      child.matrixAutoUpdate = false;
      frozenCount++;
    }
  });

  root.updateMatrix();
  root.updateMatrixWorld(true);
  return frozenCount;
}
