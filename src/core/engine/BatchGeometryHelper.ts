import * as THREE from 'three';

/**
 * Normalizes a BufferGeometry into a canonical indexed layout (`position`, `normal`,
 * optional `uv`, optional `color`) so multiple meshes sharing the same material
 * consolidate cleanly into a SINGLE `THREE.BatchedMesh` without attribute-signature splits.
 */
export function normalizeGeometryForBatch(
  source: THREE.BufferGeometry,
  options: { includeUv: boolean; includeColor: boolean }
): THREE.BufferGeometry {
  const posAttr = source.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!posAttr || posAttr.count <= 0) {
    return source;
  }

  const vertCount = posAttr.count;
  const hasNormal = Boolean(source.getAttribute('normal'));
  const hasUv = Boolean(source.getAttribute('uv'));
  const hasColor = Boolean(source.getAttribute('color'));
  const isIndexed = source.index !== null;
  const attrKeys = Object.keys(source.attributes);

  // Fast path: already matches exact canonical layout & indexed
  const expectedAttrCount = 2 + (options.includeUv ? 1 : 0) + (options.includeColor ? 1 : 0);
  if (
    isIndexed &&
    hasNormal &&
    hasUv === options.includeUv &&
    hasColor === options.includeColor &&
    attrKeys.length === expectedAttrCount
  ) {
    return source;
  }

  const out = new THREE.BufferGeometry();

  // Position (always 3-component float)
  out.setAttribute('position', posAttr);

  // Normal (compute if missing)
  if (hasNormal) {
    out.setAttribute('normal', source.getAttribute('normal'));
  } else {
    const tmp = source.clone();
    tmp.computeVertexNormals();
    out.setAttribute('normal', tmp.getAttribute('normal'));
  }

  // UV (2-component float when bucket requires UVs)
  if (options.includeUv) {
    if (hasUv) {
      out.setAttribute('uv', source.getAttribute('uv'));
    } else {
      out.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(vertCount * 2), 2));
    }
  }

  // Vertex Color (3-component float filled with neutral white 1.0 when bucket mixes AO vertex colors)
  if (options.includeColor) {
    if (hasColor) {
      const colAttr = source.getAttribute('color') as THREE.BufferAttribute;
      if (colAttr.itemSize === 3 && !colAttr.normalized) {
        out.setAttribute('color', colAttr);
      } else {
        const arr = new Float32Array(vertCount * 3);
        for (let i = 0; i < vertCount; i++) {
          arr[i * 3 + 0] = colAttr.getX(i);
          arr[i * 3 + 1] = colAttr.getY(i);
          arr[i * 3 + 2] = colAttr.getZ(i);
        }
        out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
      }
    } else {
      const arr = new Float32Array(vertCount * 3);
      arr.fill(1.0);
      out.setAttribute('color', new THREE.BufferAttribute(arr, 3));
    }
  }

  // Ensure indexed buffer (sequential indices if source was non-indexed)
  if (isIndexed && source.index) {
    out.setIndex(source.index);
  } else {
    const idxArr =
      vertCount > 65535 ? new Uint32Array(vertCount) : new Uint16Array(vertCount);
    for (let i = 0; i < vertCount; i++) {
      idxArr[i] = i;
    }
    out.setIndex(new THREE.BufferAttribute(idxArr, 1));
  }

  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}
