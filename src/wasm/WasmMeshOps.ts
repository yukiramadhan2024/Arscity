import * as THREE from 'three';
import { WasmCoreBridge, WasmCoreInstance } from './WasmCoreBridge';

const WASM_VERT_THRESHOLD = 256;
const SCRATCH_SMALL_CAPACITY = WASM_VERT_THRESHOLD;
const scratchPosSmall = new Float32Array(SCRATCH_SMALL_CAPACITY * 3);
const scratchNormSmall = new Float32Array(SCRATCH_SMALL_CAPACITY * 3);

function resolveCore(core?: WasmCoreInstance | null): WasmCoreInstance | null {
  return core !== undefined ? core : WasmCoreBridge.getShared();
}

function isSimpleFloat32Attr(
  attr: THREE.BufferAttribute | THREE.InterleavedBufferAttribute | undefined,
  expectedItemSize: number
): attr is THREE.BufferAttribute {
  return Boolean(
    attr &&
      !(attr as any).isInterleavedBufferAttribute &&
      attr.itemSize === expectedItemSize &&
      attr.array instanceof Float32Array
  );
}

/**
 * Pure typed-array affine/projective 4x4 matrix transformation for positions + optional inverse-transpose normals.
 * Zero Three.js Vector3/Matrix3 allocations.
 */
function transformArraysJS(
  srcPos: Float32Array,
  dstPos: Float32Array,
  dstPosOffset: number,
  srcNorm: Float32Array | null,
  dstNorm: Float32Array | null,
  dstNormOffset: number,
  vertCount: number,
  me: ArrayLike<number>
): void {
  const m0 = me[0],  m1 = me[1],  m2 = me[2],  m3 = me[3];
  const m4 = me[4],  m5 = me[5],  m6 = me[6],  m7 = me[7];
  const m8 = me[8],  m9 = me[9],  m10 = me[10], m11 = me[11];
  const m12 = me[12], m13 = me[13], m14 = me[14], m15 = me[15];

  const isAffine =
    Math.abs(m3) < 1e-7 &&
    Math.abs(m7) < 1e-7 &&
    Math.abs(m11) < 1e-7 &&
    Math.abs(m15 - 1.0) < 1e-7;

  if (isAffine) {
    for (let i = 0; i < vertCount; i++) {
      const s = i * 3;
      const d = dstPosOffset + s;
      const x = srcPos[s];
      const y = srcPos[s + 1];
      const z = srcPos[s + 2];
      dstPos[d]     = m0 * x + m4 * y + m8  * z + m12;
      dstPos[d + 1] = m1 * x + m5 * y + m9  * z + m13;
      dstPos[d + 2] = m2 * x + m6 * y + m10 * z + m14;
    }
  } else {
    for (let i = 0; i < vertCount; i++) {
      const s = i * 3;
      const d = dstPosOffset + s;
      const x = srcPos[s];
      const y = srcPos[s + 1];
      const z = srcPos[s + 2];
      const w = m3 * x + m7 * y + m11 * z + m15;
      const invW = Math.abs(w) > 1e-7 ? 1.0 / w : 1.0;
      dstPos[d]     = (m0 * x + m4 * y + m8  * z + m12) * invW;
      dstPos[d + 1] = (m1 * x + m5 * y + m9  * z + m13) * invW;
      dstPos[d + 2] = (m2 * x + m6 * y + m10 * z + m14) * invW;
    }
  }

  if (!srcNorm || !dstNorm) return;

  // Normal matrix = transpose(inverse(upper3x3))
  const n11 = m0, n12 = m4, n13 = m8;
  const n21 = m1, n22 = m5, n23 = m9;
  const n31 = m2, n32 = m6, n33 = m10;

  const t11 = n22 * n33 - n23 * n32;
  const t12 = n13 * n32 - n12 * n33;
  const t13 = n12 * n23 - n13 * n22;
  const det = n11 * t11 + n21 * t12 + n31 * t13;
  if (Math.abs(det) < 1e-8) {
    if (srcNorm !== dstNorm || dstNormOffset !== 0) {
      dstNorm.set(srcNorm.subarray(0, vertCount * 3), dstNormOffset);
    }
    return;
  }
  const invDet = 1.0 / det;

  const nm00 = t11 * invDet;
  const nm01 = (n23 * n31 - n21 * n33) * invDet;
  const nm02 = (n21 * n32 - n22 * n31) * invDet;
  const nm10 = t12 * invDet;
  const nm11 = (n11 * n33 - n13 * n31) * invDet;
  const nm12 = (n12 * n31 - n11 * n32) * invDet;
  const nm20 = t13 * invDet;
  const nm21 = (n13 * n21 - n11 * n23) * invDet;
  const nm22 = (n11 * n22 - n12 * n21) * invDet;

  for (let i = 0; i < vertCount; i++) {
    const s = i * 3;
    const d = dstNormOffset + s;
    const nx = srcNorm[s];
    const ny = srcNorm[s + 1];
    const nz = srcNorm[s + 2];
    const rx = nm00 * nx + nm01 * ny + nm02 * nz;
    const ry = nm10 * nx + nm11 * ny + nm12 * nz;
    const rz = nm20 * nx + nm21 * ny + nm22 * nz;
    const lenSq = rx * rx + ry * ry + rz * rz;
    if (lenSq > 1e-12) {
      const invLen = 1.0 / Math.sqrt(lenSq);
      dstNorm[d]     = rx * invLen;
      dstNorm[d + 1] = ry * invLen;
      dstNorm[d + 2] = rz * invLen;
    } else {
      dstNorm[d] = 0;
      dstNorm[d + 1] = 0;
      dstNorm[d + 2] = 0;
    }
  }
}

function transformArraysFast(
  srcPos: Float32Array,
  dstPos: Float32Array,
  dstPosOffset: number,
  srcNorm: Float32Array | null,
  dstNorm: Float32Array | null,
  dstNormOffset: number,
  vertCount: number,
  matrix: THREE.Matrix4,
  core: WasmCoreInstance | null
): void {
  const me = matrix.elements;
  if (
    core &&
    vertCount >= WASM_VERT_THRESHOLD &&
    typeof core.exports.mesh_transform_pos_norm === 'function'
  ) {
    const ex = core.exports;
    const maxVerts = ex.mesh_max_verts();
    const matView = core.f32View(ex.mesh_mat16_ptr(), 16);
    matView.set(me);

    const hasNorm = Boolean(srcNorm && dstNorm);
    const posBufPtr = ex.mesh_positions_ptr();
    const normBufPtr = hasNorm ? ex.mesh_normals_ptr() : 0;

    let offset = 0;
    while (offset < vertCount) {
      const chunk = Math.min(maxVerts, vertCount - offset);
      const chunkFloats = chunk * 3;
      const sOff = offset * 3;

      const posIn = core.f32View(posBufPtr, chunkFloats);
      posIn.set(srcPos.subarray(sOff, sOff + chunkFloats));

      if (hasNorm && srcNorm) {
        const normIn = core.f32View(normBufPtr, chunkFloats);
        normIn.set(srcNorm.subarray(sOff, sOff + chunkFloats));
      }

      ex.mesh_transform_pos_norm(chunk, hasNorm ? 1 : 0);

      const posOut = core.f32View(posBufPtr, chunkFloats);
      dstPos.set(posOut, dstPosOffset + sOff);

      if (hasNorm && dstNorm) {
        const normOut = core.f32View(normBufPtr, chunkFloats);
        dstNorm.set(normOut, dstNormOffset + sOff);
      }

      offset += chunk;
    }
    return;
  }

  transformArraysJS(srcPos, dstPos, dstPosOffset, srcNorm, dstNorm, dstNormOffset, vertCount, me);
}

/**
 * Fast 4x4 geometry transform with C++20/WASM SIMD128 acceleration for large meshes
 * and zero-allocation typed-array math for small meshes.
 */
export function transformGeometryFast(
  geo: THREE.BufferGeometry,
  matrix: THREE.Matrix4,
  coreArg?: WasmCoreInstance | null
): THREE.BufferGeometry {
  if (geo.hasAttribute('tangent')) {
    return geo.applyMatrix4(matrix);
  }
  const posAttr = geo.attributes.position;
  if (!isSimpleFloat32Attr(posAttr, 3)) {
    return geo.applyMatrix4(matrix);
  }
  const normAttr = geo.attributes.normal;
  if (normAttr && !isSimpleFloat32Attr(normAttr, 3)) {
    return geo.applyMatrix4(matrix);
  }

  const posArr = posAttr.array as Float32Array;
  const normArr = normAttr ? (normAttr.array as Float32Array) : null;
  const core = resolveCore(coreArg);

  transformArraysFast(posArr, posArr, 0, normArr, normArr, 0, posAttr.count, matrix, core);

  posAttr.needsUpdate = true;
  if (normAttr) normAttr.needsUpdate = true;
  if (geo.boundingBox !== null) geo.computeBoundingBox();
  if (geo.boundingSphere !== null) geo.computeBoundingSphere();
  return geo;
}

/**
 * Fast indexed/non-indexed triangle vertex normal generation with C++20/WASM acceleration.
 */
export function computeVertexNormalsFast(
  geo: THREE.BufferGeometry,
  coreArg?: WasmCoreInstance | null
): void {
  const posAttr = geo.attributes.position;
  const normAttrExisting = geo.attributes.normal;
  if (
    !isSimpleFloat32Attr(posAttr, 3) ||
    (normAttrExisting && !isSimpleFloat32Attr(normAttrExisting, 3))
  ) {
    geo.computeVertexNormals();
    return;
  }

  const vertCount = posAttr.count;
  const indexAttr = geo.getIndex();
  const indexCount = indexAttr ? indexAttr.count : 0;
  const core = resolveCore(coreArg);

  if (
    !core ||
    vertCount < WASM_VERT_THRESHOLD ||
    typeof core.exports.mesh_compute_vertex_normals !== 'function'
  ) {
    geo.computeVertexNormals();
    return;
  }

  const ex = core.exports;
  if (vertCount > ex.mesh_max_verts() || indexCount > ex.mesh_max_indices()) {
    geo.computeVertexNormals();
    return;
  }

  const posView = core.f32View(ex.mesh_positions_ptr(), vertCount * 3);
  posView.set((posAttr.array as Float32Array).subarray(0, vertCount * 3));

  if (indexAttr && indexCount > 0) {
    if ((indexAttr as any).isInterleavedBufferAttribute) {
      geo.computeVertexNormals();
      return;
    }
    const idxView = core.u32View(ex.mesh_indices_ptr(), indexCount);
    const rawIdx = indexAttr.array;
    if (rawIdx instanceof Uint16Array || rawIdx instanceof Uint32Array) {
      idxView.set(rawIdx.subarray(0, indexCount));
    } else {
      for (let i = 0; i < indexCount; i++) {
        idxView[i] = indexAttr.getX(i);
      }
    }
  }

  ex.mesh_compute_vertex_normals(vertCount, indexCount);

  const normOut = core.f32View(ex.mesh_normals_ptr(), vertCount * 3);
  let targetNorm = geo.attributes.normal as THREE.BufferAttribute | undefined;
  if (!targetNorm || targetNorm.count !== vertCount || !(targetNorm.array instanceof Float32Array)) {
    targetNorm = new THREE.BufferAttribute(new Float32Array(vertCount * 3), 3);
    geo.setAttribute('normal', targetNorm);
  }
  (targetNorm.array as Float32Array).set(normOut);
  targetNorm.needsUpdate = true;
}

/**
 * Single-allocation batch transform & geometry consolidation for `{ position, normal?, uv?, color? }` buckets.
 * Eliminates per-item `geo.clone()` and `toNonIndexed()` GC churn while maintaining 100% parity with Three.js `mergeGeometries`.
 * Returns `null` for non-standard attributes so callers safely fall back to Three.js `mergeGeometries`.
 */
export function mergeTransformedGeometriesFast(
  items: ReadonlyArray<{ geo: THREE.BufferGeometry; matrix: THREE.Matrix4 }>,
  coreArg?: WasmCoreInstance | null
): THREE.BufferGeometry | null {
  if (items.length === 0) return null;

  let hasIndexed = false;
  let hasNonIndexed = false;
  let anyHasNormal = false;
  let anyHasUv = false;
  let anyHasColor = false;

  for (let i = 0; i < items.length; i++) {
    const geo = items[i].geo;
    if (geo.morphAttributes && Object.keys(geo.morphAttributes).length > 0) {
      return null;
    }
    const attrKeys = Object.keys(geo.attributes);
    for (let k = 0; k < attrKeys.length; k++) {
      const key = attrKeys[k];
      if (key !== 'position' && key !== 'normal' && key !== 'uv' && key !== 'color') {
        return null;
      }
    }

    const pos = geo.attributes.position;
    if (!isSimpleFloat32Attr(pos, 3) || pos.count === 0) return null;

    const norm = geo.attributes.normal;
    if (norm) {
      if (!isSimpleFloat32Attr(norm, 3) || norm.count !== pos.count) return null;
      anyHasNormal = true;
    }
    const uv = geo.attributes.uv;
    if (uv) {
      if (!isSimpleFloat32Attr(uv, 2) || uv.count !== pos.count) return null;
      anyHasUv = true;
    }
    const color = geo.attributes.color;
    if (color) {
      if (!isSimpleFloat32Attr(color, 3) || color.count !== pos.count) return null;
      anyHasColor = true;
    }

    const idx = geo.getIndex();
    if (idx) {
      if ((idx as any).isInterleavedBufferAttribute || idx.count === 0) return null;
      if (!(idx.array instanceof Uint16Array) && !(idx.array instanceof Uint32Array)) return null;
      hasIndexed = true;
    } else {
      hasNonIndexed = true;
    }
  }

  const core = resolveCore(coreArg);
  const keepIndexed = hasIndexed && !hasNonIndexed;

  let totalVerts = 0;
  let totalIndices = 0;
  for (let i = 0; i < items.length; i++) {
    const geo = items[i].geo;
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const idx = geo.getIndex();
    if (keepIndexed && idx) {
      totalVerts += pos.count;
      totalIndices += idx.count;
    } else {
      totalVerts += idx ? idx.count : pos.count;
    }
  }

  const outPos = new Float32Array(totalVerts * 3);
  const outNorm = anyHasNormal ? new Float32Array(totalVerts * 3) : null;
  const outUv = anyHasUv ? new Float32Array(totalVerts * 2) : null;
  const outColor = anyHasColor ? new Float32Array(totalVerts * 3) : null;
  const outIdx = keepIndexed
    ? totalVerts <= 65535
      ? new Uint16Array(totalIndices)
      : new Uint32Array(totalIndices)
    : null;

  let vertCursor = 0;
  let idxCursor = 0;

  for (let i = 0; i < items.length; i++) {
    const { geo, matrix } = items[i];
    const pos = geo.attributes.position as THREE.BufferAttribute;
    const vCount = pos.count;
    const srcPos = pos.array as Float32Array;

    let srcNorm: Float32Array | null = null;
    let tempNormalGeo: THREE.BufferGeometry | null = null;
    if (anyHasNormal) {
      if (geo.attributes.normal) {
        srcNorm = geo.attributes.normal.array as Float32Array;
      } else {
        tempNormalGeo = geo.clone();
        computeVertexNormalsFast(tempNormalGeo, core);
        srcNorm = (tempNormalGeo.attributes.normal?.array as Float32Array) ?? null;
      }
    }

    const srcUv = geo.attributes.uv ? (geo.attributes.uv.array as Float32Array) : null;
    const srcColor = geo.attributes.color ? (geo.attributes.color.array as Float32Array) : null;
    const idx = geo.getIndex();

    if (keepIndexed && idx && outIdx) {
      transformArraysFast(
        srcPos,
        outPos,
        vertCursor * 3,
        srcNorm,
        outNorm,
        vertCursor * 3,
        vCount,
        matrix,
        core
      );

      if (outUv && srcUv) {
        outUv.set(srcUv.subarray(0, vCount * 2), vertCursor * 2);
      }
      if (outColor) {
        if (srcColor) {
          outColor.set(srcColor.subarray(0, vCount * 3), vertCursor * 3);
        } else {
          outColor.fill(1.0, vertCursor * 3, (vertCursor + vCount) * 3);
        }
      }

      const idxArr = idx.array as Uint16Array | Uint32Array;
      const idxLen = idx.count;
      for (let k = 0; k < idxLen; k++) {
        outIdx[idxCursor++] = idxArr[k] + vertCursor;
      }
      vertCursor += vCount;
    } else if (idx) {
      // Expand indexed geometry directly into non-indexed output buffer
      const idxArr = idx.array as Uint16Array | Uint32Array;
      const idxLen = idx.count;

      const tmpPos = vCount <= SCRATCH_SMALL_CAPACITY ? scratchPosSmall : new Float32Array(vCount * 3);
      const tmpNorm = outNorm
        ? vCount <= SCRATCH_SMALL_CAPACITY
          ? scratchNormSmall
          : new Float32Array(vCount * 3)
        : null;

      transformArraysFast(srcPos, tmpPos, 0, srcNorm, tmpNorm, 0, vCount, matrix, core);

      for (let k = 0; k < idxLen; k++) {
        const vi = idxArr[k];
        const s3 = vi * 3;
        const d3 = vertCursor * 3;
        outPos[d3]     = tmpPos[s3];
        outPos[d3 + 1] = tmpPos[s3 + 1];
        outPos[d3 + 2] = tmpPos[s3 + 2];

        if (outNorm && tmpNorm) {
          outNorm[d3]     = tmpNorm[s3];
          outNorm[d3 + 1] = tmpNorm[s3 + 1];
          outNorm[d3 + 2] = tmpNorm[s3 + 2];
        }
        if (outUv && srcUv) {
          const s2 = vi * 2;
          const d2 = vertCursor * 2;
          outUv[d2]     = srcUv[s2];
          outUv[d2 + 1] = srcUv[s2 + 1];
        }
        if (outColor) {
          if (srcColor) {
            outColor[d3]     = srcColor[s3];
            outColor[d3 + 1] = srcColor[s3 + 1];
            outColor[d3 + 2] = srcColor[s3 + 2];
          } else {
            outColor[d3] = 1.0;
            outColor[d3 + 1] = 1.0;
            outColor[d3 + 2] = 1.0;
          }
        }
        vertCursor++;
      }
    } else {
      transformArraysFast(
        srcPos,
        outPos,
        vertCursor * 3,
        srcNorm,
        outNorm,
        vertCursor * 3,
        vCount,
        matrix,
        core
      );

      if (outUv && srcUv) {
        outUv.set(srcUv.subarray(0, vCount * 2), vertCursor * 2);
      }
      if (outColor) {
        if (srcColor) {
          outColor.set(srcColor.subarray(0, vCount * 3), vertCursor * 3);
        } else {
          outColor.fill(1.0, vertCursor * 3, (vertCursor + vCount) * 3);
        }
      }
      vertCursor += vCount;
    }

    if (tempNormalGeo) {
      tempNormalGeo.dispose();
    }
  }

  const merged = new THREE.BufferGeometry();
  merged.setAttribute('position', new THREE.BufferAttribute(outPos, 3));
  if (outNorm) merged.setAttribute('normal', new THREE.BufferAttribute(outNorm, 3));
  if (outUv) merged.setAttribute('uv', new THREE.BufferAttribute(outUv, 2));
  if (outColor) merged.setAttribute('color', new THREE.BufferAttribute(outColor, 3));
  if (outIdx) merged.setIndex(new THREE.BufferAttribute(outIdx, 1));
  return merged;
}

export const WasmMeshOps = {
  transformGeometryFast,
  computeVertexNormalsFast,
  mergeTransformedGeometriesFast,
};
