#include "core/physics/CollisionKernel.hpp"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::physics {

using namespace arscity::math;

void CollisionKernel::reset(float newCellSize) noexcept {
    cellSize = newCellSize > 1.0f ? newCellSize : 16.0f;
    invCellSize = 1.0f / cellSize;
    bodyCount = 0;
    gridNodeCount = 0;
    largeBodyCount = 0;
    queryStamp = 1u;

    for (int32_t i = 0; i < COLLISION_GRID_TABLE; ++i) {
        cellHead[i] = -1;
    }
    for (int32_t i = 0; i < MAX_COLLISION_BODIES; ++i) {
        bodyLastStamp[i] = 0u;
    }

    outHitCount = 0;
    outCollided = 0;
    outHitBodyIdx = -1;
    outHitUserId = -1;
    outMtvX = 0.0f;
    outMtvZ = 0.0f;
    outNormalX = 0.0f;
    outNormalZ = 0.0f;
    outPenetration = 0.0f;
    outSweepClear = 1;
    outSweepToi = 1.0f;
    outSafeX = 0.0f;
    outSafeZ = 0.0f;
    outSlideX = 0.0f;
    outSlideZ = 0.0f;
}

uint32_t CollisionKernel::nextStamp() const noexcept {
    queryStamp++;
    if (queryStamp >= 0xFFFFFFF0u) {
        for (int32_t i = 0; i < bodyCount; ++i) {
            bodyLastStamp[i] = 0u;
        }
        queryStamp = 1u;
    }
    return queryStamp;
}

void CollisionKernel::insertBodyIntoGrid(int32_t idx) noexcept {
    const int32_t minCx = static_cast<int32_t>(floorf_fast(bodyMinX[idx] * invCellSize));
    const int32_t maxCx = static_cast<int32_t>(floorf_fast(bodyMaxX[idx] * invCellSize));
    const int32_t minCz = static_cast<int32_t>(floorf_fast(bodyMinZ[idx] * invCellSize));
    const int32_t maxCz = static_cast<int32_t>(floorf_fast(bodyMaxZ[idx] * invCellSize));

    const int32_t spanX = maxCx - minCx + 1;
    const int32_t spanZ = maxCz - minCz + 1;
    const int32_t cellSpan = spanX * spanZ;

    // Bodies spanning > 16 cells or when pool is saturated go into the dedicated large-body list
    if (cellSpan > 16 || gridNodeCount + cellSpan > COLLISION_MAX_GRID_NODES) {
        if (largeBodyCount < COLLISION_MAX_LARGE_BODIES) {
            largeBodies[largeBodyCount++] = idx;
        }
        return;
    }

    for (int32_t cz = minCz; cz <= maxCz; ++cz) {
        for (int32_t cx = minCx; cx <= maxCx; ++cx) {
            const uint32_t bucket = hashCell(cx, cz);
            const int32_t slot = gridNodeCount++;
            nodeBodyIdx[slot] = idx;
            nodeCellX[slot] = cx;
            nodeCellZ[slot] = cz;
            nodeNext[slot] = cellHead[bucket];
            cellHead[bucket] = slot;
        }
    }
}

int32_t CollisionKernel::addAabb(
    int32_t userId,
    uint32_t layerMask,
    float minX, float maxX,
    float minY, float maxY,
    float minZ, float maxZ
) noexcept {
    if (bodyCount >= MAX_COLLISION_BODIES) return -1;
    const float x0 = minf(minX, maxX);
    const float x1 = maxf(minX, maxX);
    const float y0 = minf(minY, maxY);
    const float y1 = maxf(minY, maxY);
    const float z0 = minf(minZ, maxZ);
    const float z1 = maxf(minZ, maxZ);

    const int32_t idx = bodyCount++;
    bodyUserId[idx] = userId;
    bodyLayerMask[idx] = layerMask;
    bodyKind[idx] = COLLIDER_KIND_AABB;
    bodyCx[idx] = 0.5f * (x0 + x1);
    bodyCz[idx] = 0.5f * (z0 + z1);
    bodyHalfW[idx] = maxf(0.001f, 0.5f * (x1 - x0));
    bodyHalfD[idx] = maxf(0.001f, 0.5f * (z1 - z0));
    bodyYaw[idx] = 0.0f;
    bodyCosYaw[idx] = 1.0f;
    bodySinYaw[idx] = 0.0f;
    bodyMinX[idx] = x0;
    bodyMaxX[idx] = x1;
    bodyMinY[idx] = y0;
    bodyMaxY[idx] = y1;
    bodyMinZ[idx] = z0;
    bodyMaxZ[idx] = z1;
    bodyLastStamp[idx] = 0u;

    insertBodyIntoGrid(idx);
    return idx;
}

int32_t CollisionKernel::addObb(
    int32_t userId,
    uint32_t layerMask,
    float cx, float cz,
    float halfW, float halfD,
    float yaw,
    float minY, float maxY
) noexcept {
    if (bodyCount >= MAX_COLLISION_BODIES) return -1;
    const float hw = maxf(0.001f, absf(halfW));
    const float hd = maxf(0.001f, absf(halfD));
    const float c = cosf_det(yaw);
    const float s = sinf_det(yaw);
    const float extX = absf(c) * hw + absf(s) * hd;
    const float extZ = absf(s) * hw + absf(c) * hd;

    const int32_t idx = bodyCount++;
    bodyUserId[idx] = userId;
    bodyLayerMask[idx] = layerMask;
    bodyKind[idx] = COLLIDER_KIND_OBB;
    bodyCx[idx] = cx;
    bodyCz[idx] = cz;
    bodyHalfW[idx] = hw;
    bodyHalfD[idx] = hd;
    bodyYaw[idx] = yaw;
    bodyCosYaw[idx] = c;
    bodySinYaw[idx] = s;
    bodyMinX[idx] = cx - extX;
    bodyMaxX[idx] = cx + extX;
    bodyMinY[idx] = minf(minY, maxY);
    bodyMaxY[idx] = maxf(minY, maxY);
    bodyMinZ[idx] = cz - extZ;
    bodyMaxZ[idx] = cz + extZ;
    bodyLastStamp[idx] = 0u;

    insertBodyIntoGrid(idx);
    return idx;
}

int32_t CollisionKernel::buildBroadphaseFromBuffers(int32_t count, float newCellSize) noexcept {
    cellSize = newCellSize > 1.0f ? newCellSize : 16.0f;
    invCellSize = 1.0f / cellSize;
    bodyCount = maxi(0, mini(MAX_COLLISION_BODIES, count));
    gridNodeCount = 0;
    largeBodyCount = 0;
    queryStamp = 1u;

    for (int32_t i = 0; i < COLLISION_GRID_TABLE; ++i) {
        cellHead[i] = -1;
    }

    for (int32_t i = 0; i < bodyCount; ++i) {
        bodyLastStamp[i] = 0u;
        bodyHalfW[i] = maxf(0.001f, absf(bodyHalfW[i]));
        bodyHalfD[i] = maxf(0.001f, absf(bodyHalfD[i]));
        if (bodyKind[i] == COLLIDER_KIND_AABB || absf(bodyYaw[i]) < 1e-6f) {
            bodyCosYaw[i] = 1.0f;
            bodySinYaw[i] = 0.0f;
        } else {
            bodyCosYaw[i] = cosf_det(bodyYaw[i]);
            bodySinYaw[i] = sinf_det(bodyYaw[i]);
        }
        if (bodyMinY[i] > bodyMaxY[i]) {
            const float tmp = bodyMinY[i];
            bodyMinY[i] = bodyMaxY[i];
            bodyMaxY[i] = tmp;
        }
    }

    // SIMD128 4-wide tight world AABB calculation from OBB center + half extents + cos/sin
    int32_t i = 0;
#if defined(__wasm_simd128__)
    for (; i + 4 <= bodyCount; i += 4) {
        const v128_t cx = wasm_v128_load(&bodyCx[i]);
        const v128_t cz = wasm_v128_load(&bodyCz[i]);
        const v128_t hw = wasm_v128_load(&bodyHalfW[i]);
        const v128_t hd = wasm_v128_load(&bodyHalfD[i]);
        const v128_t ac = wasm_f32x4_abs(wasm_v128_load(&bodyCosYaw[i]));
        const v128_t as = wasm_f32x4_abs(wasm_v128_load(&bodySinYaw[i]));

        const v128_t extX = wasm_f32x4_add(wasm_f32x4_mul(ac, hw), wasm_f32x4_mul(as, hd));
        const v128_t extZ = wasm_f32x4_add(wasm_f32x4_mul(as, hw), wasm_f32x4_mul(ac, hd));

        wasm_v128_store(&bodyMinX[i], wasm_f32x4_sub(cx, extX));
        wasm_v128_store(&bodyMaxX[i], wasm_f32x4_add(cx, extX));
        wasm_v128_store(&bodyMinZ[i], wasm_f32x4_sub(cz, extZ));
        wasm_v128_store(&bodyMaxZ[i], wasm_f32x4_add(cz, extZ));
    }
#endif
    for (; i < bodyCount; ++i) {
        const float ac = absf(bodyCosYaw[i]);
        const float as = absf(bodySinYaw[i]);
        const float extX = ac * bodyHalfW[i] + as * bodyHalfD[i];
        const float extZ = as * bodyHalfW[i] + ac * bodyHalfD[i];
        bodyMinX[i] = bodyCx[i] - extX;
        bodyMaxX[i] = bodyCx[i] + extX;
        bodyMinZ[i] = bodyCz[i] - extZ;
        bodyMaxZ[i] = bodyCz[i] + extZ;
    }

    for (int32_t b = 0; b < bodyCount; ++b) {
        insertBodyIntoGrid(b);
    }
    return bodyCount;
}

int32_t CollisionKernel::gatherBroadphaseCandidates(
    float minX, float maxX,
    float minY, float maxY,
    float minZ, float maxZ,
    uint32_t layerMask,
    int32_t* dstIndices,
    int32_t maxOut
) const noexcept {
    if (bodyCount <= 0 || maxOut <= 0 || layerMask == 0u) return 0;

    const float qMinX = minf(minX, maxX);
    const float qMaxX = maxf(minX, maxX);
    const float qMinY = minf(minY, maxY);
    const float qMaxY = maxf(minY, maxY);
    const float qMinZ = minf(minZ, maxZ);
    const float qMaxZ = maxf(minZ, maxZ);

    const int32_t minCx = static_cast<int32_t>(floorf_fast(qMinX * invCellSize));
    const int32_t maxCx = static_cast<int32_t>(floorf_fast(qMaxX * invCellSize));
    const int32_t minCz = static_cast<int32_t>(floorf_fast(qMinZ * invCellSize));
    const int32_t maxCz = static_cast<int32_t>(floorf_fast(qMaxZ * invCellSize));
    const int32_t cellCount = (maxCx - minCx + 1) * (maxCz - minCz + 1);

    int32_t hitCount = 0;

    // For wide-area queries (> 36 cells), run SIMD128 4-wide flat AABB sweep directly
    if (cellCount > 36) {
        int32_t i = 0;
#if defined(__wasm_simd128__)
        const v128_t vQMinX = wasm_f32x4_splat(qMinX);
        const v128_t vQMaxX = wasm_f32x4_splat(qMaxX);
        const v128_t vQMinY = wasm_f32x4_splat(qMinY);
        const v128_t vQMaxY = wasm_f32x4_splat(qMaxY);
        const v128_t vQMinZ = wasm_f32x4_splat(qMinZ);
        const v128_t vQMaxZ = wasm_f32x4_splat(qMaxZ);
        for (; i + 4 <= bodyCount && hitCount < maxOut; i += 4) {
            const v128_t bMinX = wasm_v128_load(&bodyMinX[i]);
            const v128_t bMaxX = wasm_v128_load(&bodyMaxX[i]);
            const v128_t bMinZ = wasm_v128_load(&bodyMinZ[i]);
            const v128_t bMaxZ = wasm_v128_load(&bodyMaxZ[i]);

            v128_t mask = wasm_v128_and(
                wasm_v128_and(wasm_f32x4_le(bMinX, vQMaxX), wasm_f32x4_ge(bMaxX, vQMinX)),
                wasm_v128_and(wasm_f32x4_le(bMinZ, vQMaxZ), wasm_f32x4_ge(bMaxZ, vQMinZ))
            );
            int32_t bits = wasm_i32x4_bitmask(mask);
            if (bits == 0) continue;

            const v128_t bMinY = wasm_v128_load(&bodyMinY[i]);
            const v128_t bMaxY = wasm_v128_load(&bodyMaxY[i]);
            mask = wasm_v128_and(
                mask,
                wasm_v128_and(wasm_f32x4_le(bMinY, vQMaxY), wasm_f32x4_ge(bMaxY, vQMinY))
            );
            bits = wasm_i32x4_bitmask(mask);
            if (bits == 0) continue;

            for (int32_t lane = 0; lane < 4 && hitCount < maxOut; ++lane) {
                if ((bits & (1 << lane)) != 0) {
                    const int32_t bi = i + lane;
                    if ((bodyLayerMask[bi] & layerMask) != 0u) {
                        dstIndices[hitCount++] = bi;
                    }
                }
            }
        }
#endif
        for (; i < bodyCount && hitCount < maxOut; ++i) {
            if ((bodyLayerMask[i] & layerMask) == 0u) continue;
            if (bodyMinX[i] <= qMaxX && bodyMaxX[i] >= qMinX &&
                bodyMinZ[i] <= qMaxZ && bodyMaxZ[i] >= qMinZ &&
                bodyMinY[i] <= qMaxY && bodyMaxY[i] >= qMinY) {
                dstIndices[hitCount++] = i;
            }
        }
        return hitCount;
    }

    // O(1) multi-cell spatial hash traversal with stamp deduplication
    const uint32_t stamp = nextStamp();

    for (int32_t cz = minCz; cz <= maxCz && hitCount < maxOut; ++cz) {
        for (int32_t cx = minCx; cx <= maxCx && hitCount < maxOut; ++cx) {
            int32_t slot = cellHead[hashCell(cx, cz)];
            while (slot != -1 && hitCount < maxOut) {
                if (nodeCellX[slot] == cx && nodeCellZ[slot] == cz) {
                    const int32_t bi = nodeBodyIdx[slot];
                    if (bodyLastStamp[bi] != stamp) {
                        bodyLastStamp[bi] = stamp;
                        if ((bodyLayerMask[bi] & layerMask) != 0u &&
                            bodyMinX[bi] <= qMaxX && bodyMaxX[bi] >= qMinX &&
                            bodyMinZ[bi] <= qMaxZ && bodyMaxZ[bi] >= qMinZ &&
                            bodyMinY[bi] <= qMaxY && bodyMaxY[bi] >= qMinY) {
                            dstIndices[hitCount++] = bi;
                        }
                    }
                }
                slot = nodeNext[slot];
            }
        }
    }

    // Check dedicated large bodies
    for (int32_t k = 0; k < largeBodyCount && hitCount < maxOut; ++k) {
        const int32_t bi = largeBodies[k];
        if (bodyLastStamp[bi] == stamp) continue;
        bodyLastStamp[bi] = stamp;
        if ((bodyLayerMask[bi] & layerMask) != 0u &&
            bodyMinX[bi] <= qMaxX && bodyMaxX[bi] >= qMinX &&
            bodyMinZ[bi] <= qMaxZ && bodyMaxZ[bi] >= qMinZ &&
            bodyMinY[bi] <= qMaxY && bodyMaxY[bi] >= qMinY) {
            dstIndices[hitCount++] = bi;
        }
    }

    return hitCount;
}

int32_t CollisionKernel::queryAabbBroadphase(
    float minX, float maxX,
    float minY, float maxY,
    float minZ, float maxZ,
    uint32_t layerMask
) noexcept {
    outHitCount = gatherBroadphaseCandidates(
        minX, maxX, minY, maxY, minZ, maxZ, layerMask,
        outHitIndices, MAX_COLLISION_HITS
    );
    for (int32_t i = 0; i < outHitCount; ++i) {
        outHitUserIds[i] = bodyUserId[outHitIndices[i]];
    }
    return outHitCount;
}

bool CollisionKernel::satObbVsBody(
    float ax, float az, float aHw, float aHd, float aCos, float aSin,
    int32_t bodyIdx,
    float& outPen, float& outNx, float& outNz
) const noexcept {
    // OBB A local axes: uA = (aCos, -aSin), vA = (aSin, aCos)
    const float aUx = aCos, aUz = -aSin;
    const float aVx = aSin, aVz = aCos;

    const float bCos = bodyCosYaw[bodyIdx];
    const float bSin = bodySinYaw[bodyIdx];
    const float bUx = bCos, bUz = -bSin;
    const float bVx = bSin, bVz = bCos;
    const float bHw = bodyHalfW[bodyIdx];
    const float bHd = bodyHalfD[bodyIdx];

    const float dx = ax - bodyCx[bodyIdx];
    const float dz = az - bodyCz[bodyIdx];

    const float axesX[4] = { aUx, aVx, bUx, bVx };
    const float axesZ[4] = { aUz, aVz, bUz, bVz };

    float minOverlap = 1e30f;
    float bestNx = 1.0f;
    float bestNz = 0.0f;

    for (int32_t k = 0; k < 4; ++k) {
        const float lx = axesX[k];
        const float lz = axesZ[k];

        const float rA = absf(aUx * lx + aUz * lz) * aHw + absf(aVx * lx + aVz * lz) * aHd;
        const float rB = absf(bUx * lx + bUz * lz) * bHw + absf(bVx * lx + bVz * lz) * bHd;
        const float dist = dx * lx + dz * lz;
        const float overlap = (rA + rB) - absf(dist);
        if (overlap <= 1e-6f) {
            return false;
        }
        if (overlap < minOverlap) {
            minOverlap = overlap;
            if (dist < 0.0f) {
                bestNx = -lx;
                bestNz = -lz;
            } else {
                bestNx = lx;
                bestNz = lz;
            }
        }
    }

    outPen = minOverlap;
    outNx = bestNx;
    outNz = bestNz;
    return true;
}

bool CollisionKernel::circleVsBody(
    float cx, float cz, float radius,
    int32_t bodyIdx,
    float& outPen, float& outNx, float& outNz
) const noexcept {
    const float bCos = bodyCosYaw[bodyIdx];
    const float bSin = bodySinYaw[bodyIdx];
    const float bUx = bCos, bUz = -bSin;
    const float bVx = bSin, bVz = bCos;
    const float bHw = bodyHalfW[bodyIdx];
    const float bHd = bodyHalfD[bodyIdx];

    const float dx = cx - bodyCx[bodyIdx];
    const float dz = cz - bodyCz[bodyIdx];

    // Circle center in body's local frame
    const float lx = dx * bUx + dz * bUz;
    const float lz = dx * bVx + dz * bVz;

    const float clx = clampf(lx, -bHw, bHw);
    const float clz = clampf(lz, -bHd, bHd);
    const float rx = lx - clx;
    const float rz = lz - clz;
    const float dSq = rx * rx + rz * rz;
    const float rSq = radius * radius;
    if (dSq >= rSq - 1e-9f) {
        return false;
    }

    if (dSq > 1e-10f) {
        const float d = sqrtf_fast(dSq);
        const float invD = 1.0f / d;
        const float nLocalX = rx * invD;
        const float nLocalZ = rz * invD;
        outPen = radius - d;
        outNx = nLocalX * bUx + nLocalZ * bVx;
        outNz = nLocalX * bUz + nLocalZ * bVz;
        return true;
    }

    // Circle center is inside the OBB: push out along nearest face
    const float penX = bHw - absf(lx);
    const float penZ = bHd - absf(lz);
    float nLocalX = 0.0f;
    float nLocalZ = 0.0f;
    if (penX <= penZ) {
        nLocalX = (lx >= 0.0f) ? 1.0f : -1.0f;
        outPen = penX + radius;
    } else {
        nLocalZ = (lz >= 0.0f) ? 1.0f : -1.0f;
        outPen = penZ + radius;
    }
    outNx = nLocalX * bUx + nLocalZ * bVx;
    outNz = nLocalX * bUz + nLocalZ * bVz;
    return true;
}

bool CollisionKernel::evalObbAgainstCandidates(
    float cx, float cz, float hw, float hd, float cosY, float sinY,
    float minY, float maxY, int32_t ignoreUserId,
    const int32_t* candidates, int32_t candCount,
    int32_t& hitIdx, float& bestPen, float& bestNx, float& bestNz
) const noexcept {
    const float extX = absf(cosY) * hw + absf(sinY) * hd;
    const float extZ = absf(sinY) * hw + absf(cosY) * hd;
    const float qMinX = cx - extX;
    const float qMaxX = cx + extX;
    const float qMinZ = cz - extZ;
    const float qMaxZ = cz + extZ;

    bool collided = false;
    hitIdx = -1;
    bestPen = 0.0f;
    bestNx = 0.0f;
    bestNz = 0.0f;

    for (int32_t k = 0; k < candCount; ++k) {
        const int32_t bi = candidates[k];
        if (ignoreUserId >= 0 && bodyUserId[bi] == ignoreUserId) continue;
        if (bodyMinX[bi] > qMaxX || bodyMaxX[bi] < qMinX ||
            bodyMinZ[bi] > qMaxZ || bodyMaxZ[bi] < qMinZ ||
            bodyMinY[bi] > maxY  || bodyMaxY[bi] < minY) {
            continue;
        }
        float pen = 0.0f, nx = 0.0f, nz = 0.0f;
        if (satObbVsBody(cx, cz, hw, hd, cosY, sinY, bi, pen, nx, nz)) {
            if (!collided || pen > bestPen + 1e-6f || (absf(pen - bestPen) <= 1e-6f && bi < hitIdx)) {
                collided = true;
                hitIdx = bi;
                bestPen = pen;
                bestNx = nx;
                bestNz = nz;
            }
        }
    }
    return collided;
}

bool CollisionKernel::evalCircleAgainstCandidates(
    float cx, float cz, float radius,
    float minY, float maxY, int32_t ignoreUserId,
    const int32_t* candidates, int32_t candCount,
    int32_t& hitIdx, float& bestPen, float& bestNx, float& bestNz
) const noexcept {
    const float qMinX = cx - radius;
    const float qMaxX = cx + radius;
    const float qMinZ = cz - radius;
    const float qMaxZ = cz + radius;

    bool collided = false;
    hitIdx = -1;
    bestPen = 0.0f;
    bestNx = 0.0f;
    bestNz = 0.0f;

    for (int32_t k = 0; k < candCount; ++k) {
        const int32_t bi = candidates[k];
        if (ignoreUserId >= 0 && bodyUserId[bi] == ignoreUserId) continue;
        if (bodyMinX[bi] > qMaxX || bodyMaxX[bi] < qMinX ||
            bodyMinZ[bi] > qMaxZ || bodyMaxZ[bi] < qMinZ ||
            bodyMinY[bi] > maxY  || bodyMaxY[bi] < minY) {
            continue;
        }
        float pen = 0.0f, nx = 0.0f, nz = 0.0f;
        if (circleVsBody(cx, cz, radius, bi, pen, nx, nz)) {
            if (!collided || pen > bestPen + 1e-6f || (absf(pen - bestPen) <= 1e-6f && bi < hitIdx)) {
                collided = true;
                hitIdx = bi;
                bestPen = pen;
                bestNx = nx;
                bestNz = nz;
            }
        }
    }
    return collided;
}

int32_t CollisionKernel::testObbOverlap(
    float cx, float cz,
    float halfW, float halfD,
    float yaw,
    float minY, float maxY,
    uint32_t layerMask,
    int32_t ignoreUserId
) noexcept {
    const float hw = maxf(0.001f, absf(halfW));
    const float hd = maxf(0.001f, absf(halfD));
    const float c = cosf_det(yaw);
    const float s = sinf_det(yaw);
    const float extX = absf(c) * hw + absf(s) * hd;
    const float extZ = absf(s) * hw + absf(c) * hd;
    const float y0 = minf(minY, maxY);
    const float y1 = maxf(minY, maxY);

    int32_t candidates[MAX_COLLISION_HITS];
    const int32_t candCount = gatherBroadphaseCandidates(
        cx - extX, cx + extX, y0, y1, cz - extZ, cz + extZ,
        layerMask, candidates, MAX_COLLISION_HITS
    );

    outHitCount = 0;
    outCollided = 0;
    outHitBodyIdx = -1;
    outHitUserId = -1;
    outPenetration = 0.0f;
    outNormalX = 0.0f;
    outNormalZ = 0.0f;
    outMtvX = 0.0f;
    outMtvZ = 0.0f;

    for (int32_t k = 0; k < candCount; ++k) {
        const int32_t bi = candidates[k];
        if (ignoreUserId >= 0 && bodyUserId[bi] == ignoreUserId) continue;
        float pen = 0.0f, nx = 0.0f, nz = 0.0f;
        if (satObbVsBody(cx, cz, hw, hd, c, s, bi, pen, nx, nz)) {
            if (outHitCount < MAX_COLLISION_HITS) {
                outHitIndices[outHitCount] = bi;
                outHitUserIds[outHitCount] = bodyUserId[bi];
                outHitCount++;
            }
            if (!outCollided || pen > outPenetration + 1e-6f ||
                (absf(pen - outPenetration) <= 1e-6f && bi < outHitBodyIdx)) {
                outCollided = 1;
                outHitBodyIdx = bi;
                outHitUserId = bodyUserId[bi];
                outPenetration = pen;
                outNormalX = nx;
                outNormalZ = nz;
                outMtvX = nx * pen;
                outMtvZ = nz * pen;
            }
        }
    }
    return outCollided;
}

int32_t CollisionKernel::testCircleOverlap(
    float cx, float cz,
    float radius,
    float minY, float maxY,
    uint32_t layerMask,
    int32_t ignoreUserId
) noexcept {
    const float r = maxf(0.001f, absf(radius));
    const float y0 = minf(minY, maxY);
    const float y1 = maxf(minY, maxY);

    int32_t candidates[MAX_COLLISION_HITS];
    const int32_t candCount = gatherBroadphaseCandidates(
        cx - r, cx + r, y0, y1, cz - r, cz + r,
        layerMask, candidates, MAX_COLLISION_HITS
    );

    outHitCount = 0;
    outCollided = 0;
    outHitBodyIdx = -1;
    outHitUserId = -1;
    outPenetration = 0.0f;
    outNormalX = 0.0f;
    outNormalZ = 0.0f;
    outMtvX = 0.0f;
    outMtvZ = 0.0f;

    for (int32_t k = 0; k < candCount; ++k) {
        const int32_t bi = candidates[k];
        if (ignoreUserId >= 0 && bodyUserId[bi] == ignoreUserId) continue;
        float pen = 0.0f, nx = 0.0f, nz = 0.0f;
        if (circleVsBody(cx, cz, r, bi, pen, nx, nz)) {
            if (outHitCount < MAX_COLLISION_HITS) {
                outHitIndices[outHitCount] = bi;
                outHitUserIds[outHitCount] = bodyUserId[bi];
                outHitCount++;
            }
            if (!outCollided || pen > outPenetration + 1e-6f ||
                (absf(pen - outPenetration) <= 1e-6f && bi < outHitBodyIdx)) {
                outCollided = 1;
                outHitBodyIdx = bi;
                outHitUserId = bodyUserId[bi];
                outPenetration = pen;
                outNormalX = nx;
                outNormalZ = nz;
                outMtvX = nx * pen;
                outMtvZ = nz * pen;
            }
        }
    }
    return outCollided;
}

int32_t CollisionKernel::sweepObbSegment(
    float fromX, float fromZ,
    float toX, float toZ,
    float halfW, float halfD,
    float yaw,
    float minY, float maxY,
    uint32_t layerMask,
    int32_t ignoreUserId,
    float maxStepM
) noexcept {
    const float hw = maxf(0.001f, absf(halfW));
    const float hd = maxf(0.001f, absf(halfD));
    const float c = cosf_det(yaw);
    const float s = sinf_det(yaw);
    const float extX = absf(c) * hw + absf(s) * hd;
    const float extZ = absf(s) * hw + absf(c) * hd;
    const float y0 = minf(minY, maxY);
    const float y1 = maxf(minY, maxY);

    const float sweepMinX = minf(fromX, toX) - extX - 0.1f;
    const float sweepMaxX = maxf(fromX, toX) + extX + 0.1f;
    const float sweepMinZ = minf(fromZ, toZ) - extZ - 0.1f;
    const float sweepMaxZ = maxf(fromZ, toZ) + extZ + 0.1f;

    int32_t candidates[MAX_COLLISION_HITS];
    const int32_t candCount = gatherBroadphaseCandidates(
        sweepMinX, sweepMaxX, y0, y1, sweepMinZ, sweepMaxZ,
        layerMask, candidates, MAX_COLLISION_HITS
    );

    outHitBodyIdx = -1;
    outHitUserId = -1;
    outNormalX = 0.0f;
    outNormalZ = 0.0f;
    outPenetration = 0.0f;
    outMtvX = 0.0f;
    outMtvZ = 0.0f;

    // Fast path: empty swept corridor
    if (candCount == 0) {
        outSweepClear = 1;
        outCollided = 0;
        outSweepToi = 1.0f;
        outSafeX = toX;
        outSafeZ = toZ;
        outSlideX = toX;
        outSlideZ = toZ;
        return 1;
    }

    const float dx = toX - fromX;
    const float dz = toZ - fromZ;
    const float segLen = hypot2f(dx, dz);
    const float stepSize = clampf(maxStepM, 0.15f, 2.0f);
    const int32_t steps = (segLen <= 1e-5f)
        ? 1
        : maxi(1, mini(64, static_cast<int32_t>(floorf_fast(segLen / stepSize)) + 1));

    float prevT = 0.0f;
    bool hit = false;
    float hitT = 1.0f;
    int32_t hitIdx = -1;
    float hitPen = 0.0f, hitNx = 0.0f, hitNz = 0.0f;

    for (int32_t st = 1; st <= steps; ++st) {
        const float t = static_cast<float>(st) / static_cast<float>(steps);
        const float px = fromX + dx * t;
        const float pz = fromZ + dz * t;
        int32_t curIdx = -1;
        float curPen = 0.0f, curNx = 0.0f, curNz = 0.0f;
        if (evalObbAgainstCandidates(px, pz, hw, hd, c, s, y0, y1, ignoreUserId, candidates, candCount, curIdx, curPen, curNx, curNz)) {
            hit = true;
            hitT = t;
            hitIdx = curIdx;
            hitPen = curPen;
            hitNx = curNx;
            hitNz = curNz;
            break;
        }
        prevT = t;
    }

    if (!hit) {
        outSweepClear = 1;
        outCollided = 0;
        outSweepToi = 1.0f;
        outSafeX = toX;
        outSafeZ = toZ;
        outSlideX = toX;
        outSlideZ = toZ;
        return 1;
    }

    // Refine exact impact TOI with 6 binary-search iterations on [prevT, hitT]
    float lo = prevT;
    float hi = hitT;
    for (int32_t iter = 0; iter < 6; ++iter) {
        const float mid = 0.5f * (lo + hi);
        const float mx = fromX + dx * mid;
        const float mz = fromZ + dz * mid;
        int32_t curIdx = -1;
        float curPen = 0.0f, curNx = 0.0f, curNz = 0.0f;
        if (evalObbAgainstCandidates(mx, mz, hw, hd, c, s, y0, y1, ignoreUserId, candidates, candCount, curIdx, curPen, curNx, curNz)) {
            hi = mid;
            hitIdx = curIdx;
            hitPen = curPen;
            hitNx = curNx;
            hitNz = curNz;
        } else {
            lo = mid;
        }
    }

    outSweepClear = 0;
    outCollided = 1;
    outSweepToi = lo;
    outSafeX = fromX + dx * lo;
    outSafeZ = fromZ + dz * lo;
    outHitBodyIdx = hitIdx;
    outHitUserId = (hitIdx >= 0) ? bodyUserId[hitIdx] : -1;
    outPenetration = hitPen;
    outNormalX = hitNx;
    outNormalZ = hitNz;
    outMtvX = hitNx * hitPen;
    outMtvZ = hitNz * hitPen;

    // Project remaining displacement onto contact tangent for clean wall sliding
    const float remX = toX - outSafeX;
    const float remZ = toZ - outSafeZ;
    const float dotN = remX * hitNx + remZ * hitNz;
    float slideCandX = outSafeX + (remX - hitNx * dotN);
    float slideCandZ = outSafeZ + (remZ - hitNz * dotN);

    // Verify slide target is collision-free; otherwise keep safe contact point
    int32_t slideHitIdx = -1;
    float sPen = 0.0f, sNx = 0.0f, sNz = 0.0f;
    if (evalObbAgainstCandidates(slideCandX, slideCandZ, hw, hd, c, s, y0, y1, ignoreUserId, candidates, candCount, slideHitIdx, sPen, sNx, sNz)) {
        outSlideX = outSafeX;
        outSlideZ = outSafeZ;
    } else {
        outSlideX = slideCandX;
        outSlideZ = slideCandZ;
    }

    return 0;
}

int32_t CollisionKernel::sweepCircleSegment(
    float fromX, float fromZ,
    float toX, float toZ,
    float radius,
    float minY, float maxY,
    uint32_t layerMask,
    int32_t ignoreUserId,
    float maxStepM
) noexcept {
    const float r = maxf(0.001f, absf(radius));
    const float y0 = minf(minY, maxY);
    const float y1 = maxf(minY, maxY);

    const float sweepMinX = minf(fromX, toX) - r - 0.1f;
    const float sweepMaxX = maxf(fromX, toX) + r + 0.1f;
    const float sweepMinZ = minf(fromZ, toZ) - r - 0.1f;
    const float sweepMaxZ = maxf(fromZ, toZ) + r + 0.1f;

    int32_t candidates[MAX_COLLISION_HITS];
    const int32_t candCount = gatherBroadphaseCandidates(
        sweepMinX, sweepMaxX, y0, y1, sweepMinZ, sweepMaxZ,
        layerMask, candidates, MAX_COLLISION_HITS
    );

    outHitBodyIdx = -1;
    outHitUserId = -1;
    outNormalX = 0.0f;
    outNormalZ = 0.0f;
    outPenetration = 0.0f;
    outMtvX = 0.0f;
    outMtvZ = 0.0f;

    if (candCount == 0) {
        outSweepClear = 1;
        outCollided = 0;
        outSweepToi = 1.0f;
        outSafeX = toX;
        outSafeZ = toZ;
        outSlideX = toX;
        outSlideZ = toZ;
        return 1;
    }

    const float dx = toX - fromX;
    const float dz = toZ - fromZ;
    const float segLen = hypot2f(dx, dz);
    const float stepSize = clampf(maxStepM, 0.15f, 2.0f);
    const int32_t steps = (segLen <= 1e-5f)
        ? 1
        : maxi(1, mini(64, static_cast<int32_t>(floorf_fast(segLen / stepSize)) + 1));

    float prevT = 0.0f;
    bool hit = false;
    float hitT = 1.0f;
    int32_t hitIdx = -1;
    float hitPen = 0.0f, hitNx = 0.0f, hitNz = 0.0f;

    for (int32_t st = 1; st <= steps; ++st) {
        const float t = static_cast<float>(st) / static_cast<float>(steps);
        const float px = fromX + dx * t;
        const float pz = fromZ + dz * t;
        int32_t curIdx = -1;
        float curPen = 0.0f, curNx = 0.0f, curNz = 0.0f;
        if (evalCircleAgainstCandidates(px, pz, r, y0, y1, ignoreUserId, candidates, candCount, curIdx, curPen, curNx, curNz)) {
            hit = true;
            hitT = t;
            hitIdx = curIdx;
            hitPen = curPen;
            hitNx = curNx;
            hitNz = curNz;
            break;
        }
        prevT = t;
    }

    if (!hit) {
        outSweepClear = 1;
        outCollided = 0;
        outSweepToi = 1.0f;
        outSafeX = toX;
        outSafeZ = toZ;
        outSlideX = toX;
        outSlideZ = toZ;
        return 1;
    }

    float lo = prevT;
    float hi = hitT;
    for (int32_t iter = 0; iter < 6; ++iter) {
        const float mid = 0.5f * (lo + hi);
        const float mx = fromX + dx * mid;
        const float mz = fromZ + dz * mid;
        int32_t curIdx = -1;
        float curPen = 0.0f, curNx = 0.0f, curNz = 0.0f;
        if (evalCircleAgainstCandidates(mx, mz, r, y0, y1, ignoreUserId, candidates, candCount, curIdx, curPen, curNx, curNz)) {
            hi = mid;
            hitIdx = curIdx;
            hitPen = curPen;
            hitNx = curNx;
            hitNz = curNz;
        } else {
            lo = mid;
        }
    }

    outSweepClear = 0;
    outCollided = 1;
    outSweepToi = lo;
    outSafeX = fromX + dx * lo;
    outSafeZ = fromZ + dz * lo;
    outHitBodyIdx = hitIdx;
    outHitUserId = (hitIdx >= 0) ? bodyUserId[hitIdx] : -1;
    outPenetration = hitPen;
    outNormalX = hitNx;
    outNormalZ = hitNz;
    outMtvX = hitNx * hitPen;
    outMtvZ = hitNz * hitPen;

    const float remX = toX - outSafeX;
    const float remZ = toZ - outSafeZ;
    const float dotN = remX * hitNx + remZ * hitNz;
    const float slideCandX = outSafeX + (remX - hitNx * dotN);
    const float slideCandZ = outSafeZ + (remZ - hitNz * dotN);

    int32_t slideHitIdx = -1;
    float sPen = 0.0f, sNx = 0.0f, sNz = 0.0f;
    if (evalCircleAgainstCandidates(slideCandX, slideCandZ, r, y0, y1, ignoreUserId, candidates, candCount, slideHitIdx, sPen, sNx, sNz)) {
        outSlideX = outSafeX;
        outSlideZ = outSafeZ;
    } else {
        outSlideX = slideCandX;
        outSlideZ = slideCandZ;
    }

    return 0;
}

int32_t CollisionKernel::batchSweepObb(int32_t count, float maxStepM) noexcept {
    const int32_t n = maxi(0, mini(MAX_COLLISION_QUERIES, count));
    int32_t clearCount = 0;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t clear = sweepObbSegment(
            queryFromX[i], queryFromZ[i],
            queryToX[i], queryToZ[i],
            queryHalfW[i], queryHalfD[i],
            queryYaw[i],
            queryMinY[i], queryMaxY[i],
            queryLayerMask[i],
            queryIgnoreUserId[i],
            maxStepM
        );
        outBatchClear[i] = static_cast<uint8_t>(clear);
        outBatchToi[i] = outSweepToi;
        outBatchSafeX[i] = outSafeX;
        outBatchSafeZ[i] = outSafeZ;
        outBatchSlideX[i] = outSlideX;
        outBatchSlideZ[i] = outSlideZ;
        outBatchNormalX[i] = outNormalX;
        outBatchNormalZ[i] = outNormalZ;
        outBatchHitUserId[i] = outHitUserId;
        clearCount += clear;
    }
    return clearCount;
}

int32_t CollisionKernel::batchTestCircles(int32_t count) noexcept {
    const int32_t n = maxi(0, mini(MAX_COLLISION_QUERIES, count));
    int32_t hitCount = 0;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t hit = testCircleOverlap(
            queryFromX[i], queryFromZ[i],
            queryHalfW[i],
            queryMinY[i], queryMaxY[i],
            queryLayerMask[i],
            queryIgnoreUserId[i]
        );
        outBatchClear[i] = static_cast<uint8_t>(hit ? 0 : 1);
        outBatchToi[i] = hit ? 0.0f : 1.0f;
        outBatchSafeX[i] = queryFromX[i] + outMtvX;
        outBatchSafeZ[i] = queryFromZ[i] + outMtvZ;
        outBatchSlideX[i] = outBatchSafeX[i];
        outBatchSlideZ[i] = outBatchSafeZ[i];
        outBatchNormalX[i] = outNormalX;
        outBatchNormalZ[i] = outNormalZ;
        outBatchHitUserId[i] = outHitUserId;
        hitCount += hit;
    }
    return hitCount;
}

} // namespace arscity::physics
