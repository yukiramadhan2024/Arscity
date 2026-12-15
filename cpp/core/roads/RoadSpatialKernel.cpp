#include "core/roads/RoadSpatialKernel.hpp"

namespace arscity::roads {

using namespace arscity::math;

void RoadSpatialKernel::reset() noexcept {
    edgeCount = 0;
    segCount = 0;
    gridEntryCount = 0;
    currentVisitToken = 0;
    gridOverflowed = false;
    for (int32_t i = 0; i < SPATIAL_GRID_CELLS; ++i) {
        gridHead[i] = -1;
    }
    for (int32_t i = 0; i < MAX_SPATIAL_ROAD_EDGES; ++i) {
        edgeVisitStamp[i] = 0;
    }
    outEdgeSlot = -1;
    outDist = 0.0f;
    outProjX = 0.0f;
    outProjZ = 0.0f;
    outNormX = 0.0f;
    outNormZ = 0.0f;
    outTanX = 0.0f;
    outTanZ = 1.0f;
    outT = 0.0f;
    outAngle = 0.0f;
    outAsphaltHalfW = 4.0f;
    outCorridorHalfW = 4.0f;
}

void RoadSpatialKernel::insertEdgeIntoGrid(int32_t eSlot) noexcept {
    if (gridOverflowed) return;
    const int32_t minCx = maxi(0, mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast((edgeMinX[eSlot] + SPATIAL_GRID_HALF) * SPATIAL_GRID_INV_CELL))));
    const int32_t maxCx = maxi(0, mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast((edgeMaxX[eSlot] + SPATIAL_GRID_HALF) * SPATIAL_GRID_INV_CELL))));
    const int32_t minCz = maxi(0, mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast((edgeMinZ[eSlot] + SPATIAL_GRID_HALF) * SPATIAL_GRID_INV_CELL))));
    const int32_t maxCz = maxi(0, mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast((edgeMaxZ[eSlot] + SPATIAL_GRID_HALF) * SPATIAL_GRID_INV_CELL))));

    for (int32_t cz = minCz; cz <= maxCz; ++cz) {
        const int32_t rowBase = cz * SPATIAL_GRID_DIM;
        for (int32_t cx = minCx; cx <= maxCx; ++cx) {
            if (gridEntryCount >= MAX_SPATIAL_GRID_ENTRIES) {
                gridOverflowed = true;
                return;
            }
            const int32_t cellIdx = rowBase + cx;
            const int32_t entryIdx = gridEntryCount++;
            gridEntryEdge[entryIdx] = eSlot;
            gridEntryNext[entryIdx] = gridHead[cellIdx];
            gridHead[cellIdx] = entryIdx;
        }
    }
}

int32_t RoadSpatialKernel::addCubicEdge(
    float p0x, float p0z,
    float p1x, float p1z,
    float p2x, float p2z,
    float p3x, float p3z,
    float edgeLength,
    float asphaltHalfW,
    float corridorHalfW
) noexcept {
    if (edgeCount >= MAX_SPATIAL_ROAD_EDGES) return -1;

    int32_t numSamples = static_cast<int32_t>(floorf_fast(edgeLength * 1.5f - 1e-5f) + 1.0f);
    numSamples = maxi(12, mini(60, numSamples));
    if (segCount + numSamples > MAX_SPATIAL_ROAD_SEGS) return -1;

    const int32_t eSlot = edgeCount++;
    const int32_t startSeg = segCount;
    edgeStartSeg[eSlot] = startSeg;
    edgeSegCount[eSlot] = numSamples;
    edgeAsphaltHalfW[eSlot] = asphaltHalfW;
    edgeCorridorHalfW[eSlot] = corridorHalfW;

    float minX = 1e9f, maxX = -1e9f;
    float minZ = 1e9f, maxZ = -1e9f;

    const Vec3 b0{p0x, 0.0f, p0z};
    const Vec3 b1{p1x, 0.0f, p1z};
    const Vec3 b2{p2x, 0.0f, p2z};
    const Vec3 b3{p3x, 0.0f, p3z};

    const float invSamples = 1.0f / static_cast<float>(numSamples);
    Vec3 prevPt = sampleCubicBezier(b0, b1, b2, b3, 0.0f);
    minX = minf(minX, prevPt.x);
    maxX = maxf(maxX, prevPt.x);
    minZ = minf(minZ, prevPt.z);
    maxZ = maxf(maxZ, prevPt.z);

    float prevT = 0.0f;
    for (int32_t i = 1; i <= numSamples; ++i) {
        const float tCurr = static_cast<float>(i) * invSamples;
        const Vec3 currPt = sampleCubicBezier(b0, b1, b2, b3, tCurr);

        minX = minf(minX, currPt.x);
        maxX = maxf(maxX, currPt.x);
        minZ = minf(minZ, currPt.z);
        maxZ = maxf(maxZ, currPt.z);

        const float dx = currPt.x - prevPt.x;
        const float dz = currPt.z - prevPt.z;
        const float l2 = dx * dx + dz * dz;
        const float invL = l2 > 1e-6f ? (1.0f / sqrtf_fast(l2)) : 0.0f;

        const int32_t sIdx = segCount++;
        segAx[sIdx] = prevPt.x;
        segAz[sIdx] = prevPt.z;
        segBx[sIdx] = currPt.x;
        segBz[sIdx] = currPt.z;
        segLenSq[sIdx] = l2;
        segInvLen[sIdx] = invL;
        segT0[sIdx] = prevT;
        segT1[sIdx] = tCurr;

        prevPt = currPt;
        prevT = tCurr;
    }

    edgeMinX[eSlot] = minX;
    edgeMaxX[eSlot] = maxX;
    edgeMinZ[eSlot] = minZ;
    edgeMaxZ[eSlot] = maxZ;
    insertEdgeIntoGrid(eSlot);
    return eSlot;
}

int32_t RoadSpatialKernel::addLinearEdge(
    float ax, float az,
    float bx, float bz,
    float asphaltHalfW,
    float corridorHalfW
) noexcept {
    if (edgeCount >= MAX_SPATIAL_ROAD_EDGES) return -1;
    if (segCount + 1 > MAX_SPATIAL_ROAD_SEGS) return -1;

    const int32_t eSlot = edgeCount++;
    edgeStartSeg[eSlot] = segCount;
    edgeSegCount[eSlot] = 1;
    edgeAsphaltHalfW[eSlot] = asphaltHalfW;
    edgeCorridorHalfW[eSlot] = corridorHalfW;
    edgeMinX[eSlot] = minf(ax, bx);
    edgeMaxX[eSlot] = maxf(ax, bx);
    edgeMinZ[eSlot] = minf(az, bz);
    edgeMaxZ[eSlot] = maxf(az, bz);

    const float dx = bx - ax;
    const float dz = bz - az;
    const float l2 = dx * dx + dz * dz;
    const float invL = l2 > 1e-6f ? (1.0f / sqrtf_fast(l2)) : 0.0f;

    const int32_t sIdx = segCount++;
    segAx[sIdx] = ax;
    segAz[sIdx] = az;
    segBx[sIdx] = bx;
    segBz[sIdx] = bz;
    segLenSq[sIdx] = l2;
    segInvLen[sIdx] = invL;
    segT0[sIdx] = 0.0f;
    segT1[sIdx] = 1.0f;
    insertEdgeIntoGrid(eSlot);
    return eSlot;
}

int32_t RoadSpatialKernel::queryNearestSample(
    float px,
    float pz,
    int32_t excludeEdgeSlot,
    float maxDist
) noexcept {
    outEdgeSlot = -1;
    float bestDistSq = (maxDist > 0.0f) ? (maxDist * maxDist) : 1e24f;
    float bestProjX = 0.0f;
    float bestProjZ = 0.0f;
    float bestTanX = 0.0f;
    float bestTanZ = 1.0f;
    float bestT = 0.0f;
    int32_t bestEdge = -1;

    auto evaluateEdgeCandidate = [&](int32_t e) noexcept {
        if (e == excludeEdgeSlot) return;

        // O(1) edge AABB lower-bound reject
        float dxBox = 0.0f;
        if (px < edgeMinX[e]) dxBox = edgeMinX[e] - px;
        else if (px > edgeMaxX[e]) dxBox = px - edgeMaxX[e];

        float dzBox = 0.0f;
        if (pz < edgeMinZ[e]) dzBox = edgeMinZ[e] - pz;
        else if (pz > edgeMaxZ[e]) dzBox = pz - edgeMaxZ[e];

        if (dxBox * dxBox + dzBox * dzBox >= bestDistSq) return;

        const int32_t sStart = edgeStartSeg[e];
        const int32_t sEnd = sStart + edgeSegCount[e];
        for (int32_t s = sStart; s < sEnd; ++s) {
            const float l2 = segLenSq[s];
            if (l2 <= 1e-6f) continue;

            const float ax = segAx[s];
            const float az = segAz[s];
            const float dx = segBx[s] - ax;
            const float dz = segBz[s] - az;
            const float u = clampf(((px - ax) * dx + (pz - az) * dz) / l2, 0.0f, 1.0f);
            const float qx = ax + u * dx;
            const float qz = az + u * dz;
            const float rx = px - qx;
            const float rz = pz - qz;
            const float dSq = rx * rx + rz * rz;

            if (dSq < bestDistSq) {
                bestDistSq = dSq;
                bestProjX = qx;
                bestProjZ = qz;
                const float invL = segInvLen[s];
                bestTanX = dx * invL;
                bestTanZ = dz * invL;
                bestT = segT0[s] + (segT1[s] - segT0[s]) * u;
                bestEdge = e;
            }
        }
    };

    const bool canUseGrid =
        !gridOverflowed &&
        edgeCount > 12 &&
        px >= -SPATIAL_GRID_HALF && px <= SPATIAL_GRID_HALF &&
        pz >= -SPATIAL_GRID_HALF && pz <= SPATIAL_GRID_HALF;

    if (canUseGrid) {
        currentVisitToken++;
        if (currentVisitToken == 0) {
            for (int32_t i = 0; i < MAX_SPATIAL_ROAD_EDGES; ++i) edgeVisitStamp[i] = 0;
            currentVisitToken = 1;
        }
        const uint32_t token = currentVisitToken;

        const float fx = (px + SPATIAL_GRID_HALF) * SPATIAL_GRID_INV_CELL;
        const float fz = (pz + SPATIAL_GRID_HALF) * SPATIAL_GRID_INV_CELL;
        const int32_t qcx = maxi(0, mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(fx))));
        const int32_t qcz = maxi(0, mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(fz))));
        const float cellLocalX = fx - static_cast<float>(qcx);
        const float cellLocalZ = fz - static_cast<float>(qcz);
        const float minEdgeOffsetM = minf(minf(cellLocalX, 1.0f - cellLocalX), minf(cellLocalZ, 1.0f - cellLocalZ)) * SPATIAL_GRID_CELL_SIZE;

        const int32_t maxRing = (maxDist > 0.0f)
            ? mini(SPATIAL_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(maxDist * SPATIAL_GRID_INV_CELL)) + 1)
            : (SPATIAL_GRID_DIM - 1);

        auto scanCell = [&](int32_t cx, int32_t cz) noexcept {
            int32_t entry = gridHead[cz * SPATIAL_GRID_DIM + cx];
            while (entry >= 0) {
                const int32_t e = gridEntryEdge[entry];
                if (edgeVisitStamp[e] != token) {
                    edgeVisitStamp[e] = token;
                    evaluateEdgeCandidate(e);
                }
                entry = gridEntryNext[entry];
            }
        };

        for (int32_t r = 0; r <= maxRing; ++r) {
            if (r == 0) {
                scanCell(qcx, qcz);
            } else {
                const int32_t zTop = qcz - r;
                const int32_t zBot = qcz + r;
                const int32_t xStart = maxi(0, qcx - r);
                const int32_t xEnd = mini(SPATIAL_GRID_DIM - 1, qcx + r);
                if (zTop >= 0) {
                    for (int32_t cx = xStart; cx <= xEnd; ++cx) scanCell(cx, zTop);
                }
                if (zBot < SPATIAL_GRID_DIM) {
                    for (int32_t cx = xStart; cx <= xEnd; ++cx) scanCell(cx, zBot);
                }

                const int32_t xLeft = qcx - r;
                const int32_t xRight = qcx + r;
                const int32_t zStart = maxi(0, qcz - r + 1);
                const int32_t zEnd = mini(SPATIAL_GRID_DIM - 1, qcz + r - 1);
                if (xLeft >= 0) {
                    for (int32_t cz = zStart; cz <= zEnd; ++cz) scanCell(xLeft, cz);
                }
                if (xRight < SPATIAL_GRID_DIM) {
                    for (int32_t cz = zStart; cz <= zEnd; ++cz) scanCell(xRight, cz);
                }
            }

            // Conservative exact lower bound on any unseen cell in rings > r:
            // Any point in ring >= r+1 is at least r * cellSize + minEdgeOffsetM away from (px, pz).
            const float minUnseenDist = static_cast<float>(r) * SPATIAL_GRID_CELL_SIZE + minEdgeOffsetM;
            if ((bestEdge >= 0 && minUnseenDist * minUnseenDist >= bestDistSq) ||
                (maxDist > 0.0f && minUnseenDist >= maxDist)) {
                break;
            }
        }
    } else {
        for (int32_t e = 0; e < edgeCount; ++e) {
            evaluateEdgeCandidate(e);
        }
    }

    if (bestEdge < 0) return -1;

    const float dist = sqrtf_fast(bestDistSq);
    float nx = -bestTanZ;
    float nz = bestTanX;
    if (dist > 1e-4f) {
        const float invD = 1.0f / dist;
        nx = (px - bestProjX) * invD;
        nz = (pz - bestProjZ) * invD;
    } else {
        const float nLen = hypot2f(nx, nz);
        if (nLen > 1e-6f) {
            nx /= nLen;
            nz /= nLen;
        }
    }

    outEdgeSlot = bestEdge;
    outDist = dist;
    outProjX = bestProjX;
    outProjZ = bestProjZ;
    outNormX = nx;
    outNormZ = nz;
    outTanX = bestTanX;
    outTanZ = bestTanZ;
    outT = bestT;
    outAngle = atan2f_det(bestTanX, bestTanZ);
    outAsphaltHalfW = edgeAsphaltHalfW[bestEdge];
    outCorridorHalfW = edgeCorridorHalfW[bestEdge];
    return bestEdge;
}

} // namespace arscity::roads
