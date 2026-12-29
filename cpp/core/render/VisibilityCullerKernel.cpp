#include "core/render/VisibilityCullerKernel.hpp"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::render {

using namespace arscity::math;

void VisibilityCullerKernel::reset(int32_t count) noexcept {
    const int32_t n = maxi(0, mini(MAX_VIS_OBJECTS, count));
    for (int32_t i = 0; i < n; ++i) {
        flags[i] = VIS_FLAG_ACTIVE;
        prevLodTier[i] = VIS_LOD_CULLED;
        outVisibleMask[i] = 0u;
        outLodTier[i] = VIS_LOD_CULLED;
        outDistSq[i] = 0.0f;
    }
    outVisibleCount = 0;
    outFrustumCulledCount = 0;
    outDistanceCulledCount = 0;
    outLod0Count = 0;
    outLod1Count = 0;
    outLod2Count = 0;
}

void VisibilityCullerKernel::setFrustumPlane(int32_t planeIdx, float a, float b, float c, float d) noexcept {
    if (planeIdx < 0 || planeIdx >= 6) return;
    const float len = sqrtf_fast(a * a + b * b + c * c);
    const float inv = (len > 1e-6f) ? (1.0f / len) : 1.0f;
    const float na = a * inv;
    const float nb = b * inv;
    const float nc = c * inv;
    const float nd = d * inv;
    planes[planeIdx * 4 + 0] = na;
    planes[planeIdx * 4 + 1] = nb;
    planes[planeIdx * 4 + 2] = nc;
    planes[planeIdx * 4 + 3] = nd;
    absPlanes[planeIdx * 4 + 0] = absf(na);
    absPlanes[planeIdx * 4 + 1] = absf(nb);
    absPlanes[planeIdx * 4 + 2] = absf(nc);
    absPlanes[planeIdx * 4 + 3] = 0.0f;
}

void VisibilityCullerKernel::extractFrustumPlanes() noexcept {
    const float* m = viewProjMatrix;
    setFrustumPlane(0, m[3] + m[0], m[7] + m[4], m[11] + m[8],  m[15] + m[12]); // Left
    setFrustumPlane(1, m[3] - m[0], m[7] - m[4], m[11] - m[8],  m[15] - m[12]); // Right
    setFrustumPlane(2, m[3] + m[1], m[7] + m[5], m[11] + m[9],  m[15] + m[13]); // Bottom
    setFrustumPlane(3, m[3] - m[1], m[7] - m[5], m[11] - m[9],  m[15] - m[13]); // Top
    setFrustumPlane(4, m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]); // Near
    setFrustumPlane(5, m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]); // Far
}

int32_t VisibilityCullerKernel::cullSpheresBatch(
    int32_t count,
    float camX, float camY, float camZ,
    float lod0Dist, float lod1Dist, float maxDist,
    float nearBypassDist,
    float hysteresisM
) noexcept {
    const int32_t n = maxi(0, mini(MAX_VIS_OBJECTS, count));
    const float safeMaxDist = maxf(0.1f, maxDist);
    const float maxDistSq = safeMaxDist * safeMaxDist;
    const float nearBypassSq = maxf(0.0f, nearBypassDist) * maxf(0.0f, nearBypassDist);
    const float safeLod0 = maxf(0.0f, lod0Dist);
    const float safeLod1 = maxf(safeLod0, lod1Dist);

    outVisibleCount = 0;
    outFrustumCulledCount = 0;
    outDistanceCulledCount = 0;
    outLod0Count = 0;
    outLod1Count = 0;
    outLod2Count = 0;

    int32_t i = 0;

#if defined(__wasm_simd128__)
    const v128_t vCamX = wasm_f32x4_splat(camX);
    const v128_t vCamY = wasm_f32x4_splat(camY);
    const v128_t vCamZ = wasm_f32x4_splat(camZ);
    const v128_t vMaxDistSq = wasm_f32x4_splat(maxDistSq);
    const v128_t vNearSq = wasm_f32x4_splat(nearBypassSq);
    const v128_t vZero = wasm_f32x4_splat(0.0f);

    v128_t vPa[6], vPb[6], vPc[6], vPd[6];
    for (int p = 0; p < 6; ++p) {
        vPa[p] = wasm_f32x4_splat(planes[p * 4 + 0]);
        vPb[p] = wasm_f32x4_splat(planes[p * 4 + 1]);
        vPc[p] = wasm_f32x4_splat(planes[p * 4 + 2]);
        vPd[p] = wasm_f32x4_splat(planes[p * 4 + 3]);
    }

    for (; i + 4 <= n; i += 4) {
        const v128_t cx = wasm_v128_load(&centerX[i]);
        const v128_t cy = wasm_v128_load(&centerY[i]);
        const v128_t cz = wasm_v128_load(&centerZ[i]);
        const v128_t rad = wasm_f32x4_max(vZero, wasm_v128_load(&radius[i]));
        const v128_t negRad = wasm_f32x4_neg(rad);

        const v128_t dx = wasm_f32x4_sub(cx, vCamX);
        const v128_t dy = wasm_f32x4_sub(cy, vCamY);
        const v128_t dz = wasm_f32x4_sub(cz, vCamZ);
        const v128_t dSq = wasm_f32x4_add(
            wasm_f32x4_mul(dx, dx),
            wasm_f32x4_add(wasm_f32x4_mul(dy, dy), wasm_f32x4_mul(dz, dz))
        );
        wasm_v128_store(&outDistSq[i], dSq);

        const int32_t distOkBits = wasm_i32x4_bitmask(wasm_f32x4_le(dSq, vMaxDistSq));
        const int32_t nearBits = wasm_i32x4_bitmask(wasm_f32x4_lt(dSq, vNearSq));

        v128_t frustumOk = wasm_i32x4_splat(-1);
        for (int p = 0; p < 6; ++p) {
            const v128_t sDist = wasm_f32x4_add(
                wasm_f32x4_add(wasm_f32x4_mul(vPa[p], cx), wasm_f32x4_mul(vPb[p], cy)),
                wasm_f32x4_add(wasm_f32x4_mul(vPc[p], cz), vPd[p])
            );
            frustumOk = wasm_v128_and(frustumOk, wasm_f32x4_ge(sDist, negRad));
        }
        const int32_t frustumBits = wasm_i32x4_bitmask(frustumOk);

        for (int32_t lane = 0; lane < 4; ++lane) {
            const int32_t idx = i + lane;
            const uint8_t f = flags[idx];
            if ((f & VIS_FLAG_ACTIVE) == 0u) {
                outVisibleMask[idx] = 0u;
                outLodTier[idx] = VIS_LOD_CULLED;
                prevLodTier[idx] = VIS_LOD_CULLED;
                continue;
            }
            const bool forceVis = (f & VIS_FLAG_ALWAYS_VISIBLE) != 0u;
            const bool distOk = ((distOkBits & (1 << lane)) != 0);
            const bool nearOk = ((nearBits & (1 << lane)) != 0);
            const bool frustOk = ((frustumBits & (1 << lane)) != 0);

            if (!forceVis && !distOk) {
                outVisibleMask[idx] = 0u;
                outLodTier[idx] = VIS_LOD_CULLED;
                prevLodTier[idx] = VIS_LOD_CULLED;
                outDistanceCulledCount++;
                continue;
            }
            if (!forceVis && !nearOk && !frustOk) {
                outVisibleMask[idx] = 0u;
                outLodTier[idx] = VIS_LOD_CULLED;
                prevLodTier[idx] = VIS_LOD_CULLED;
                outFrustumCulledCount++;
                continue;
            }
            emitVisibleObject(idx, outDistSq[idx], safeLod0, safeLod1, hysteresisM);
        }
    }
#endif

    for (; i < n; ++i) {
        const float cx = centerX[i];
        const float cy = centerY[i];
        const float cz = centerZ[i];
        const float dx = cx - camX;
        const float dy = cy - camY;
        const float dz = cz - camZ;
        const float dSq = dx * dx + dy * dy + dz * dz;
        outDistSq[i] = dSq;

        const uint8_t f = flags[i];
        if ((f & VIS_FLAG_ACTIVE) == 0u) {
            outVisibleMask[i] = 0u;
            outLodTier[i] = VIS_LOD_CULLED;
            prevLodTier[i] = VIS_LOD_CULLED;
            continue;
        }
        const bool forceVis = (f & VIS_FLAG_ALWAYS_VISIBLE) != 0u;
        if (!forceVis && dSq > maxDistSq) {
            outVisibleMask[i] = 0u;
            outLodTier[i] = VIS_LOD_CULLED;
            prevLodTier[i] = VIS_LOD_CULLED;
            outDistanceCulledCount++;
            continue;
        }

        if (!forceVis && dSq >= nearBypassSq) {
            const float negR = -maxf(0.0f, radius[i]);
            bool inside = true;
            for (int p = 0; p < 6; ++p) {
                const float sDist = planes[p * 4 + 0] * cx +
                                    planes[p * 4 + 1] * cy +
                                    planes[p * 4 + 2] * cz +
                                    planes[p * 4 + 3];
                if (sDist < negR) {
                    inside = false;
                    break;
                }
            }
            if (!inside) {
                outVisibleMask[i] = 0u;
                outLodTier[i] = VIS_LOD_CULLED;
                prevLodTier[i] = VIS_LOD_CULLED;
                outFrustumCulledCount++;
                continue;
            }
        }

        emitVisibleObject(i, dSq, safeLod0, safeLod1, hysteresisM);
    }

    return outVisibleCount;
}

int32_t VisibilityCullerKernel::cullAabbsBatch(
    int32_t count,
    float camX, float camY, float camZ,
    float lod0Dist, float lod1Dist, float maxDist,
    float nearBypassDist,
    float hysteresisM
) noexcept {
    const int32_t n = maxi(0, mini(MAX_VIS_OBJECTS, count));
    const float safeMaxDist = maxf(0.1f, maxDist);
    const float maxDistSq = safeMaxDist * safeMaxDist;
    const float nearBypassSq = maxf(0.0f, nearBypassDist) * maxf(0.0f, nearBypassDist);
    const float safeLod0 = maxf(0.0f, lod0Dist);
    const float safeLod1 = maxf(safeLod0, lod1Dist);

    outVisibleCount = 0;
    outFrustumCulledCount = 0;
    outDistanceCulledCount = 0;
    outLod0Count = 0;
    outLod1Count = 0;
    outLod2Count = 0;

    int32_t i = 0;

#if defined(__wasm_simd128__)
    const v128_t vCamX = wasm_f32x4_splat(camX);
    const v128_t vCamY = wasm_f32x4_splat(camY);
    const v128_t vCamZ = wasm_f32x4_splat(camZ);
    const v128_t vMaxDistSq = wasm_f32x4_splat(maxDistSq);
    const v128_t vNearSq = wasm_f32x4_splat(nearBypassSq);
    const v128_t vZero = wasm_f32x4_splat(0.0f);

    v128_t vPa[6], vPb[6], vPc[6], vPd[6];
    v128_t vAa[6], vAb[6], vAc[6];
    for (int p = 0; p < 6; ++p) {
        vPa[p] = wasm_f32x4_splat(planes[p * 4 + 0]);
        vPb[p] = wasm_f32x4_splat(planes[p * 4 + 1]);
        vPc[p] = wasm_f32x4_splat(planes[p * 4 + 2]);
        vPd[p] = wasm_f32x4_splat(planes[p * 4 + 3]);
        vAa[p] = wasm_f32x4_splat(absPlanes[p * 4 + 0]);
        vAb[p] = wasm_f32x4_splat(absPlanes[p * 4 + 1]);
        vAc[p] = wasm_f32x4_splat(absPlanes[p * 4 + 2]);
    }

    for (; i + 4 <= n; i += 4) {
        const v128_t cx = wasm_v128_load(&centerX[i]);
        const v128_t cy = wasm_v128_load(&centerY[i]);
        const v128_t cz = wasm_v128_load(&centerZ[i]);
        const v128_t hx = wasm_f32x4_max(vZero, wasm_v128_load(&halfExtX[i]));
        const v128_t hy = wasm_f32x4_max(vZero, wasm_v128_load(&halfExtY[i]));
        const v128_t hz = wasm_f32x4_max(vZero, wasm_v128_load(&halfExtZ[i]));

        const v128_t dx = wasm_f32x4_sub(cx, vCamX);
        const v128_t dy = wasm_f32x4_sub(cy, vCamY);
        const v128_t dz = wasm_f32x4_sub(cz, vCamZ);
        const v128_t dSq = wasm_f32x4_add(
            wasm_f32x4_mul(dx, dx),
            wasm_f32x4_add(wasm_f32x4_mul(dy, dy), wasm_f32x4_mul(dz, dz))
        );
        wasm_v128_store(&outDistSq[i], dSq);

        const int32_t distOkBits = wasm_i32x4_bitmask(wasm_f32x4_le(dSq, vMaxDistSq));
        const int32_t nearBits = wasm_i32x4_bitmask(wasm_f32x4_lt(dSq, vNearSq));

        v128_t frustumOk = wasm_i32x4_splat(-1);
        for (int p = 0; p < 6; ++p) {
            const v128_t sDist = wasm_f32x4_add(
                wasm_f32x4_add(wasm_f32x4_mul(vPa[p], cx), wasm_f32x4_mul(vPb[p], cy)),
                wasm_f32x4_add(wasm_f32x4_mul(vPc[p], cz), vPd[p])
            );
            const v128_t rEff = wasm_f32x4_add(
                wasm_f32x4_mul(vAa[p], hx),
                wasm_f32x4_add(wasm_f32x4_mul(vAb[p], hy), wasm_f32x4_mul(vAc[p], hz))
            );
            frustumOk = wasm_v128_and(frustumOk, wasm_f32x4_ge(wasm_f32x4_add(sDist, rEff), vZero));
        }
        const int32_t frustumBits = wasm_i32x4_bitmask(frustumOk);

        for (int32_t lane = 0; lane < 4; ++lane) {
            const int32_t idx = i + lane;
            const uint8_t f = flags[idx];
            if ((f & VIS_FLAG_ACTIVE) == 0u) {
                outVisibleMask[idx] = 0u;
                outLodTier[idx] = VIS_LOD_CULLED;
                prevLodTier[idx] = VIS_LOD_CULLED;
                continue;
            }
            const bool forceVis = (f & VIS_FLAG_ALWAYS_VISIBLE) != 0u;
            const bool distOk = ((distOkBits & (1 << lane)) != 0);
            const bool nearOk = ((nearBits & (1 << lane)) != 0);
            const bool frustOk = ((frustumBits & (1 << lane)) != 0);

            if (!forceVis && !distOk) {
                outVisibleMask[idx] = 0u;
                outLodTier[idx] = VIS_LOD_CULLED;
                prevLodTier[idx] = VIS_LOD_CULLED;
                outDistanceCulledCount++;
                continue;
            }
            if (!forceVis && !nearOk && !frustOk) {
                outVisibleMask[idx] = 0u;
                outLodTier[idx] = VIS_LOD_CULLED;
                prevLodTier[idx] = VIS_LOD_CULLED;
                outFrustumCulledCount++;
                continue;
            }
            emitVisibleObject(idx, outDistSq[idx], safeLod0, safeLod1, hysteresisM);
        }
    }
#endif

    for (; i < n; ++i) {
        const float cx = centerX[i];
        const float cy = centerY[i];
        const float cz = centerZ[i];
        const float dx = cx - camX;
        const float dy = cy - camY;
        const float dz = cz - camZ;
        const float dSq = dx * dx + dy * dy + dz * dz;
        outDistSq[i] = dSq;

        const uint8_t f = flags[i];
        if ((f & VIS_FLAG_ACTIVE) == 0u) {
            outVisibleMask[i] = 0u;
            outLodTier[i] = VIS_LOD_CULLED;
            prevLodTier[i] = VIS_LOD_CULLED;
            continue;
        }
        const bool forceVis = (f & VIS_FLAG_ALWAYS_VISIBLE) != 0u;
        if (!forceVis && dSq > maxDistSq) {
            outVisibleMask[i] = 0u;
            outLodTier[i] = VIS_LOD_CULLED;
            prevLodTier[i] = VIS_LOD_CULLED;
            outDistanceCulledCount++;
            continue;
        }

        if (!forceVis && dSq >= nearBypassSq) {
            const float hx = maxf(0.0f, halfExtX[i]);
            const float hy = maxf(0.0f, halfExtY[i]);
            const float hz = maxf(0.0f, halfExtZ[i]);
            bool inside = true;
            for (int p = 0; p < 6; ++p) {
                const float sDist = planes[p * 4 + 0] * cx +
                                    planes[p * 4 + 1] * cy +
                                    planes[p * 4 + 2] * cz +
                                    planes[p * 4 + 3];
                const float rEff = absPlanes[p * 4 + 0] * hx +
                                   absPlanes[p * 4 + 1] * hy +
                                   absPlanes[p * 4 + 2] * hz;
                if (sDist + rEff < 0.0f) {
                    inside = false;
                    break;
                }
            }
            if (!inside) {
                outVisibleMask[i] = 0u;
                outLodTier[i] = VIS_LOD_CULLED;
                prevLodTier[i] = VIS_LOD_CULLED;
                outFrustumCulledCount++;
                continue;
            }
        }

        emitVisibleObject(i, dSq, safeLod0, safeLod1, hysteresisM);
    }

    return outVisibleCount;
}

int32_t VisibilityCullerKernel::cullMixedBatch(
    int32_t count,
    float camX, float camY, float camZ,
    float lod0Dist, float lod1Dist, float maxDist,
    float nearBypassDist,
    float hysteresisM
) noexcept {
    const int32_t n = maxi(0, mini(MAX_VIS_OBJECTS, count));
    const float safeMaxDist = maxf(0.1f, maxDist);
    const float maxDistSq = safeMaxDist * safeMaxDist;
    const float nearBypassSq = maxf(0.0f, nearBypassDist) * maxf(0.0f, nearBypassDist);
    const float safeLod0 = maxf(0.0f, lod0Dist);
    const float safeLod1 = maxf(safeLod0, lod1Dist);

    outVisibleCount = 0;
    outFrustumCulledCount = 0;
    outDistanceCulledCount = 0;
    outLod0Count = 0;
    outLod1Count = 0;
    outLod2Count = 0;

    for (int32_t i = 0; i < n; ++i) {
        const float cx = centerX[i];
        const float cy = centerY[i];
        const float cz = centerZ[i];
        const float dx = cx - camX;
        const float dy = cy - camY;
        const float dz = cz - camZ;
        const float dSq = dx * dx + dy * dy + dz * dz;
        outDistSq[i] = dSq;

        const uint8_t f = flags[i];
        if ((f & VIS_FLAG_ACTIVE) == 0u) {
            outVisibleMask[i] = 0u;
            outLodTier[i] = VIS_LOD_CULLED;
            prevLodTier[i] = VIS_LOD_CULLED;
            continue;
        }
        const bool forceVis = (f & VIS_FLAG_ALWAYS_VISIBLE) != 0u;
        if (!forceVis && dSq > maxDistSq) {
            outVisibleMask[i] = 0u;
            outLodTier[i] = VIS_LOD_CULLED;
            prevLodTier[i] = VIS_LOD_CULLED;
            outDistanceCulledCount++;
            continue;
        }

        if (!forceVis && dSq >= nearBypassSq) {
            const bool useAabb = (f & VIS_FLAG_USE_AABB) != 0u;
            const float r = maxf(0.0f, radius[i]);
            const float hx = maxf(0.0f, halfExtX[i]);
            const float hy = maxf(0.0f, halfExtY[i]);
            const float hz = maxf(0.0f, halfExtZ[i]);
            bool inside = true;
            for (int p = 0; p < 6; ++p) {
                const float sDist = planes[p * 4 + 0] * cx +
                                    planes[p * 4 + 1] * cy +
                                    planes[p * 4 + 2] * cz +
                                    planes[p * 4 + 3];
                const float rEff = useAabb
                    ? (absPlanes[p * 4 + 0] * hx + absPlanes[p * 4 + 1] * hy + absPlanes[p * 4 + 2] * hz)
                    : r;
                if (sDist + rEff < 0.0f) {
                    inside = false;
                    break;
                }
            }
            if (!inside) {
                outVisibleMask[i] = 0u;
                outLodTier[i] = VIS_LOD_CULLED;
                prevLodTier[i] = VIS_LOD_CULLED;
                outFrustumCulledCount++;
                continue;
            }
        }

        emitVisibleObject(i, dSq, safeLod0, safeLod1, hysteresisM);
    }

    return outVisibleCount;
}

} // namespace arscity::render
