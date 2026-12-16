import * as THREE from 'three';
import { WasmCoreInstance } from './WasmCoreBridge';

export interface ArenaBufferViews {
  posPtr: number;
  normPtr: number;
  uvPtr: number | null;
  colPtr: number | null;
  tintPtr?: number | null;
  idxPtr: number;
  vertCount: number;
  indexCount: number;
}

/**
 * Zero-overhead helpers to extract Three.js BufferGeometries from static WASM C++20 arenas.
 * Copies only the active slice into standalone TypedArrays owned cleanly by BufferGeometry.
 */
export class WasmGeometryBridge {
  public static extractIndexedGeometry(
    core: WasmCoreInstance,
    views: ArenaBufferViews,
    options: { includeColor?: boolean; includeNormal?: boolean; includeUv?: boolean; includeTintMask?: boolean } = {}
  ): THREE.BufferGeometry {
    const geom = new THREE.BufferGeometry();
    const { posPtr, normPtr, uvPtr, colPtr, tintPtr, idxPtr, vertCount, indexCount } = views;
    if (vertCount <= 0 || indexCount <= 0) return geom;

    const posSlice = new Float32Array(core.f32View(posPtr, vertCount * 3));
    geom.setAttribute('position', new THREE.BufferAttribute(posSlice, 3));

    if (options.includeNormal !== false && normPtr) {
      const normSlice = new Float32Array(core.f32View(normPtr, vertCount * 3));
      geom.setAttribute('normal', new THREE.BufferAttribute(normSlice, 3));
    }

    if (options.includeUv !== false && uvPtr) {
      const uvSlice = new Float32Array(core.f32View(uvPtr, vertCount * 2));
      geom.setAttribute('uv', new THREE.BufferAttribute(uvSlice, 2));
    }

    if (options.includeColor && colPtr) {
      const colSlice = new Float32Array(core.f32View(colPtr, vertCount * 3));
      geom.setAttribute('color', new THREE.BufferAttribute(colSlice, 3));
    }

    if (options.includeTintMask && tintPtr) {
      const tintSlice = new Float32Array(core.f32View(tintPtr, vertCount));
      geom.setAttribute('aTintMask', new THREE.BufferAttribute(tintSlice, 1));
    }

    const rawIdx = core.u32View(idxPtr, indexCount);
    if (vertCount <= 65535) {
      const idx16 = new Uint16Array(indexCount);
      for (let i = 0; i < indexCount; i++) idx16[i] = rawIdx[i];
      geom.setIndex(new THREE.BufferAttribute(idx16, 1));
    } else {
      geom.setIndex(new THREE.BufferAttribute(new Uint32Array(rawIdx), 1));
    }

    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }

  /**
   * Extracts a specific sub-range `[rangeStart .. rangeStart + rangeCount)` from a multi-material
   * arena into an independent compacted indexed BufferGeometry (preserving only referenced vertices).
   */
  public static extractSubRangeGeometry(
    core: WasmCoreInstance,
    views: ArenaBufferViews,
    rangeStart: number,
    rangeCount: number,
    options: { includeColor?: boolean; includeUv?: boolean; includeTintMask?: boolean } = {}
  ): THREE.BufferGeometry | null {
    if (rangeCount <= 0 || views.vertCount <= 0) return null;

    const srcIdx = core.u32View(views.idxPtr, views.indexCount);
    const srcPos = core.f32View(views.posPtr, views.vertCount * 3);
    const srcNorm = views.normPtr ? core.f32View(views.normPtr, views.vertCount * 3) : null;
    const srcUv = options.includeUv !== false && views.uvPtr ? core.f32View(views.uvPtr, views.vertCount * 2) : null;
    const srcCol = options.includeColor && views.colPtr ? core.f32View(views.colPtr, views.vertCount * 3) : null;
    const srcTint = options.includeTintMask && views.tintPtr ? core.f32View(views.tintPtr, views.vertCount) : null;

    const remap = new Int32Array(views.vertCount).fill(-1);
    const compactOrig: number[] = [];
    const localIndices = new Uint32Array(rangeCount);

    for (let i = 0; i < rangeCount; i++) {
      const origV = srcIdx[rangeStart + i];
      let mapped = remap[origV];
      if (mapped < 0) {
        mapped = compactOrig.length;
        remap[origV] = mapped;
        compactOrig.push(origV);
      }
      localIndices[i] = mapped;
    }

    const vLen = compactOrig.length;
    const posOut = new Float32Array(vLen * 3);
    const normOut = srcNorm ? new Float32Array(vLen * 3) : null;
    const uvOut = srcUv ? new Float32Array(vLen * 2) : null;
    const colOut = srcCol ? new Float32Array(vLen * 3) : null;
    const tintOut = srcTint ? new Float32Array(vLen) : null;

    for (let i = 0; i < vLen; i++) {
      const ov = compactOrig[i];
      posOut[i * 3 + 0] = srcPos[ov * 3 + 0];
      posOut[i * 3 + 1] = srcPos[ov * 3 + 1];
      posOut[i * 3 + 2] = srcPos[ov * 3 + 2];
      if (normOut && srcNorm) {
        normOut[i * 3 + 0] = srcNorm[ov * 3 + 0];
        normOut[i * 3 + 1] = srcNorm[ov * 3 + 1];
        normOut[i * 3 + 2] = srcNorm[ov * 3 + 2];
      }
      if (uvOut && srcUv) {
        uvOut[i * 2 + 0] = srcUv[ov * 2 + 0];
        uvOut[i * 2 + 1] = srcUv[ov * 2 + 1];
      }
      if (colOut && srcCol) {
        colOut[i * 3 + 0] = srcCol[ov * 3 + 0];
        colOut[i * 3 + 1] = srcCol[ov * 3 + 1];
        colOut[i * 3 + 2] = srcCol[ov * 3 + 2];
      }
      if (tintOut && srcTint) {
        tintOut[i] = srcTint[ov];
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(posOut, 3));
    if (normOut) geom.setAttribute('normal', new THREE.BufferAttribute(normOut, 3));
    if (uvOut) geom.setAttribute('uv', new THREE.BufferAttribute(uvOut, 2));
    if (colOut) geom.setAttribute('color', new THREE.BufferAttribute(colOut, 3));
    if (tintOut) geom.setAttribute('aTintMask', new THREE.BufferAttribute(tintOut, 1));

    if (vLen <= 65535) {
      const idx16 = new Uint16Array(rangeCount);
      for (let i = 0; i < rangeCount; i++) idx16[i] = localIndices[i];
      geom.setIndex(new THREE.BufferAttribute(idx16, 1));
    } else {
      geom.setIndex(new THREE.BufferAttribute(localIndices, 1));
    }

    geom.computeBoundingBox();
    geom.computeBoundingSphere();
    return geom;
  }

  public static extractFromBuildingArena(
    core: WasmCoreInstance,
    rangeIndex: number,
    options: { includeColor?: boolean; includeUv?: boolean } = {}
  ): THREE.BufferGeometry | null {
    const ex = core.exports;
    const views: ArenaBufferViews = {
      posPtr: ex.bld_positions_ptr(),
      normPtr: ex.bld_normals_ptr(),
      uvPtr: ex.bld_uvs_ptr(),
      colPtr: ex.bld_colors_ptr(),
      idxPtr: ex.bld_indices_ptr(),
      vertCount: ex.bld_vert_count(),
      indexCount: ex.bld_index_count(),
    };
    return this.extractSubRangeGeometry(
      core,
      views,
      ex.bld_range_start(rangeIndex),
      ex.bld_range_count(rangeIndex),
      options
    );
  }
}
