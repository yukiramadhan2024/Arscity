#include "core/zoning/ZoningGeometryKernel.hpp"

namespace arscity::zoning {

using namespace arscity::math;

void ZoningGeometryKernel::reset() noexcept {
    obbCount = 0;
    roadSegCount = 0;
    candidateCount = 0;
    lotCount = 0;
    polyOutArea = 0.0f;
    polyOutCentroidX = 0.0f;
    polyOutCentroidZ = 0.0f;
    obbGrid.clear(24.0f);
    resetSpatialEval();
}

int32_t ZoningGeometryKernel::addExistingOBB(
    float cx,
    float cz,
    float width,
    float length,
    float rotationY,
    float padMargin
) noexcept {
    if (obbCount >= MAX_ZONING_OBBS) return -1;
    const float hw = maxf(0.1f, width * 0.5f + padMargin);
    const float hl = maxf(0.1f, length * 0.5f + padMargin);
    const int32_t idx = obbCount++;
    existingObbs[idx] = {
        cx, cz, hw, hl,
        cosf_det(rotationY),
        sinf_det(rotationY),
        hypot2f(hw, hl)
    };
    obbGrid.insert(idx, cx, cz);
    return idx;
}

void ZoningGeometryKernel::addRoadSegment(float ax, float az, float bx, float bz, float halfWidth) noexcept {
    if (roadSegCount >= MAX_ZONING_ROADS) return;
    roadSegs[roadSegCount++] = {ax, az, bx, bz, halfWidth};
}

int32_t ZoningGeometryKernel::addCandidateOBB(
    float cx,
    float cz,
    float width,
    float length,
    float rotationY,
    float gsbMargin
) noexcept {
    if (candidateCount >= MAX_ZONING_CANDIDATES) return -1;
    const float hw = maxf(0.1f, width * 0.5f);
    const float hl = maxf(0.1f, length * 0.5f);
    const int32_t idx = candidateCount++;
    candidates[idx] = {
        cx, cz, hw, hl,
        cosf_det(rotationY),
        sinf_det(rotationY),
        hypot2f(hw, hl)
    };
    candidateGsbMargin[idx] = gsbMargin;
    candidateFlags[idx] = 0;
    return idx;
}

int32_t ZoningGeometryKernel::addLotComplianceInput(const LotComplianceInput& inp) noexcept {
    if (lotCount >= MAX_ZONING_LOTS) return -1;
    const int32_t idx = lotCount++;
    lotInputs[idx] = inp;
    return idx;
}

void ZoningGeometryKernel::computePolygonAreaAndCentroid(int32_t vertCount) noexcept {
    const int32_t n = mini(MAX_POLY_VERTS, vertCount);
    if (n < 3) {
        polyOutArea = 0.0f;
        polyOutCentroidX = 0.0f;
        polyOutCentroidZ = 0.0f;
        return;
    }

    float signedArea2 = 0.0f;
    float cx = 0.0f;
    float cz = 0.0f;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t j = (i + 1) % n;
        const float x0 = polyVerts[i * 2 + 0];
        const float z0 = polyVerts[i * 2 + 1];
        const float x1 = polyVerts[j * 2 + 0];
        const float z1 = polyVerts[j * 2 + 1];
        const float cross = x0 * z1 - x1 * z0;
        signedArea2 += cross;
        cx += (x0 + x1) * cross;
        cz += (z0 + z1) * cross;
    }

    polyOutArea = absf(signedArea2) * 0.5f;
    if (absf(signedArea2) > 1e-5f) {
        const float inv = 1.0f / (3.0f * signedArea2);
        polyOutCentroidX = cx * inv;
        polyOutCentroidZ = cz * inv;
    } else {
        float sx = 0.0f, sz = 0.0f;
        for (int32_t i = 0; i < n; ++i) {
            sx += polyVerts[i * 2 + 0];
            sz += polyVerts[i * 2 + 1];
        }
        polyOutCentroidX = sx / static_cast<float>(n);
        polyOutCentroidZ = sz / static_cast<float>(n);
    }
}

bool ZoningGeometryKernel::isPointInPolygon(float px, float pz, int32_t vertCount) const noexcept {
    const int32_t n = mini(MAX_POLY_VERTS, vertCount);
    if (n < 3) return false;
    bool inside = false;
    for (int32_t i = 0, j = n - 1; i < n; j = i++) {
        const float xi = polyVerts[i * 2 + 0], zi = polyVerts[i * 2 + 1];
        const float xj = polyVerts[j * 2 + 0], zj = polyVerts[j * 2 + 1];
        const bool intersect = ((zi > pz) != (zj > pz)) &&
                               (px < (xj - xi) * (pz - zi) / ((zj - zi) + 1e-12f) + xi);
        if (intersect) inside = !inside;
    }
    return inside;
}

bool ZoningGeometryKernel::obbOverlapSAT(const OrientedBox2D& a, const OrientedBox2D& b) noexcept {
    // Quick bounding-circle rejection
    const float dx = b.cx - a.cx;
    const float dz = b.cz - a.cz;
    const float sumR = a.boundRadius + b.boundRadius;
    if (dx * dx + dz * dz >= sumR * sumR) return false;

    // 4 SAT separating axes: a.axisX, a.axisZ, b.axisX, b.axisZ
    const float axX[2] = {a.cosR, -a.sinR};
    const float axZ[2] = {a.sinR,  a.cosR};
    const float bxX[2] = {b.cosR, -b.sinR};
    const float bxZ[2] = {b.sinR,  b.cosR};

    auto separatedOnAxis = [&](float ux, float uz) -> bool {
        const float centerProj = absf(dx * ux + dz * uz);
        const float rA = a.halfW * absf(axX[0] * ux + axX[1] * uz) + a.halfL * absf(axZ[0] * ux + axZ[1] * uz);
        const float rB = b.halfW * absf(bxX[0] * ux + bxX[1] * uz) + b.halfL * absf(bxZ[0] * ux + bxZ[1] * uz);
        return centerProj >= (rA + rB);
    };

    if (separatedOnAxis(axX[0], axX[1])) return false;
    if (separatedOnAxis(axZ[0], axZ[1])) return false;
    if (separatedOnAxis(bxX[0], bxX[1])) return false;
    if (separatedOnAxis(bxZ[0], bxZ[1])) return false;
    return true;
}

int32_t ZoningGeometryKernel::checkCandidatesBatch() noexcept {
    int32_t validCount = 0;

    for (int32_t i = 0; i < candidateCount; ++i) {
        const OrientedBox2D& cand = candidates[i];
        int32_t flag = 0;

        // 1. O(1) SpatialHash OBB SAT collision check against existing buildings
        bool bldOverlap = false;
        obbGrid.queryRadius(cand.cx, cand.cz, cand.boundRadius + 32.0f, [&](int32_t oIdx) -> bool {
            if (obbOverlapSAT(cand, existingObbs[oIdx])) {
                bldOverlap = true;
                return false;
            }
            return true;
        });
        if (bldOverlap) flag |= 1;

        // 2. Road corridor + GSB setback check across candidate center & 4 corners
        const float gsb = candidateGsbMargin[i];
        const float cornersX[5] = {
            cand.cx,
            cand.cx + cand.cosR * cand.halfW + cand.sinR * cand.halfL,
            cand.cx - cand.cosR * cand.halfW + cand.sinR * cand.halfL,
            cand.cx + cand.cosR * cand.halfW - cand.sinR * cand.halfL,
            cand.cx - cand.cosR * cand.halfW - cand.sinR * cand.halfL,
        };
        const float cornersZ[5] = {
            cand.cz,
            cand.cz - cand.sinR * cand.halfW + cand.cosR * cand.halfL,
            cand.cz + cand.sinR * cand.halfW + cand.cosR * cand.halfL,
            cand.cz - cand.sinR * cand.halfW - cand.cosR * cand.halfL,
            cand.cz + cand.sinR * cand.halfW - cand.cosR * cand.halfL,
        };

        bool roadHit = false;
        for (int32_t r = 0; r < roadSegCount && !roadHit; ++r) {
            const RoadClearanceSeg2D& s = roadSegs[r];
            const float reqDist = s.halfWidth + gsb;
            for (int32_t c = 0; c < 5; ++c) {
                if (pointToSegmentDist2D(cornersX[c], cornersZ[c], s.ax, s.az, s.bx, s.bz) < reqDist) {
                    roadHit = true;
                    break;
                }
            }
        }
        if (roadHit) flag |= 2;

        candidateFlags[i] = flag;
        if (flag == 0) validCount++;
    }

    return validCount;
}

int32_t ZoningGeometryKernel::evaluateLotsComplianceBatch() noexcept {
    int32_t compliantCount = 0;
    for (int32_t i = 0; i < lotCount; ++i) {
        const LotComplianceInput& l = lotInputs[i];
        const float safeArea = maxf(1.0f, l.lotAreaM2);
        const float kdbRatio = l.footprintAreaM2 / safeArea;
        const float klb = l.totalFloorAreaM2 / safeArea;
        const float kdhRatio = clampf(l.greenAreaM2 / safeArea, 0.0f, 1.0f);

        lotKdbPct[i] = roundf_det(kdbRatio * 1000.0f) * 0.1f;
        lotKlbActual[i] = roundf_det(klb * 100.0f) * 0.01f;
        lotKdhPct[i] = roundf_det(kdhRatio * 1000.0f) * 0.1f;

        int32_t mask = 0;
        if (kdbRatio > l.maxKdbRatio + 1e-4f) mask |= 1;
        if (klb > l.maxKlb + 1e-4f) mask |= 2;
        if (kdhRatio + 1e-4f < l.minKdhRatio) mask |= 4;
        lotViolationMask[i] = mask;
        if (mask == 0) compliantCount++;
    }
    return compliantCount;
}

void ZoningGeometryKernel::resetSpatialEval() noexcept {
    spatialLotCount = 0;
    spatialBldCount = 0;
    spatialLotVertCount = 0;
    spatialBldVertCount = 0;
    spatialMatchCount = 0;
}

int32_t ZoningGeometryKernel::addSpatialLot(
    int32_t vertOffset,
    int32_t vertCount,
    int32_t frontIdx,
    int32_t rearIdx,
    int32_t side0Idx,
    int32_t side1Idx,
    int32_t isParking
) noexcept {
    if (spatialLotCount >= MAX_SPATIAL_LOTS || vertCount < 3 || vertOffset < 0 ||
        vertOffset + vertCount > MAX_SPATIAL_LOT_VERTS) {
        return -1;
    }

    float minX = spatialLotVerts[vertOffset * 2 + 0];
    float maxX = minX;
    float minZ = spatialLotVerts[vertOffset * 2 + 1];
    float maxZ = minZ;
    for (int32_t i = 1; i < vertCount; ++i) {
        const float x = spatialLotVerts[(vertOffset + i) * 2 + 0];
        const float z = spatialLotVerts[(vertOffset + i) * 2 + 1];
        minX = minf(minX, x);
        maxX = maxf(maxX, x);
        minZ = minf(minZ, z);
        maxZ = maxf(maxZ, z);
    }

    if (vertOffset + vertCount > spatialLotVertCount) {
        spatialLotVertCount = vertOffset + vertCount;
    }

    const int32_t idx = spatialLotCount++;
    spatialLots[idx] = {
        vertOffset,
        vertCount,
        frontIdx,
        rearIdx,
        side0Idx,
        side1Idx,
        isParking,
        minX,
        maxX,
        minZ,
        maxZ
    };
    return idx;
}

int32_t ZoningGeometryKernel::addSpatialBuilding(
    int32_t vertOffset,
    int32_t vertCount,
    float cx,
    float cz,
    float groundArea,
    float totalFloorArea,
    int32_t floorCount
) noexcept {
    if (spatialBldCount >= MAX_SPATIAL_BLDS || vertCount < 3 || vertOffset < 0 ||
        vertOffset + vertCount > MAX_SPATIAL_BLD_VERTS) {
        return -1;
    }

    float minX = cx;
    float maxX = cx;
    float minZ = cz;
    float maxZ = cz;
    for (int32_t i = 0; i < vertCount; ++i) {
        const float x = spatialBldVerts[(vertOffset + i) * 2 + 0];
        const float z = spatialBldVerts[(vertOffset + i) * 2 + 1];
        minX = minf(minX, x);
        maxX = maxf(maxX, x);
        minZ = minf(minZ, z);
        maxZ = maxf(maxZ, z);
    }

    if (vertOffset + vertCount > spatialBldVertCount) {
        spatialBldVertCount = vertOffset + vertCount;
    }

    const int32_t idx = spatialBldCount++;
    spatialBlds[idx] = {
        vertOffset,
        vertCount,
        floorCount,
        cx,
        cz,
        groundArea,
        totalFloorArea,
        minX,
        maxX,
        minZ,
        maxZ
    };
    return idx;
}

namespace {

inline bool isPointInFlatPoly(
    double px,
    double pz,
    const float* verts,
    int32_t offset,
    int32_t count
) noexcept {
    if (count < 3) return false;
    bool inside = false;
    for (int32_t i = 0, j = count - 1; i < count; j = i++) {
        const double xi = static_cast<double>(verts[(offset + i) * 2 + 0]);
        const double zi = static_cast<double>(verts[(offset + i) * 2 + 1]);
        const double xj = static_cast<double>(verts[(offset + j) * 2 + 0]);
        const double zj = static_cast<double>(verts[(offset + j) * 2 + 1]);
        if (((zi > pz) != (zj > pz)) &&
            (px < ((xj - xi) * (pz - zi)) / (zj - zi) + xi)) {
            inside = !inside;
        }
    }
    return inside;
}

inline double distPointToSegExact(
    double px,
    double pz,
    double ax,
    double az,
    double bx,
    double bz
) noexcept {
    const double dx = bx - ax;
    const double dz = bz - az;
    const double l2 = dx * dx + dz * dz;
    if (l2 == 0.0) {
        const double pdx = px - ax;
        const double pdz = pz - az;
        return __builtin_sqrt(pdx * pdx + pdz * pdz);
    }
    double t = ((px - ax) * dx + (pz - az) * dz) / l2;
    if (t < 0.0) t = 0.0;
    else if (t > 1.0) t = 1.0;
    const double projX = ax + t * dx;
    const double projZ = az + t * dz;
    const double rx = px - projX;
    const double rz = pz - projZ;
    return __builtin_sqrt(rx * rx + rz * rz);
}

inline double minDistPolyToSegExact(
    const float* bVerts,
    int32_t bOff,
    int32_t bCount,
    double ax,
    double az,
    double bx,
    double bz
) noexcept {
    double minDist = 1e30;
    for (int32_t k = 0; k < bCount; ++k) {
        const double vx = static_cast<double>(bVerts[(bOff + k) * 2 + 0]);
        const double vz = static_cast<double>(bVerts[(bOff + k) * 2 + 1]);
        const double d = distPointToSegExact(vx, vz, ax, az, bx, bz);
        if (d < minDist) minDist = d;
    }
    return minDist;
}

} // namespace

int32_t ZoningGeometryKernel::evaluateLotsSpatialBatch() noexcept {
    spatialMatchCount = 0;

    for (int32_t li = 0; li < spatialLotCount; ++li) {
        const LotSpatialDesc& lot = spatialLots[li];
        spatialLotMatchOffset[li] = spatialMatchCount;
        spatialLotMatchCount[li] = 0;
        spatialLotGroundArea[li] = 0.0f;
        spatialLotTotalFloorArea[li] = 0.0f;
        spatialLotHighestFloor[li] = 0;
        spatialLotMinGsbFront[li] = -1.0f;
        spatialLotMinGsbSide[li] = -1.0f;
        spatialLotMinGsbRear[li] = -1.0f;

        if (lot.isParking != 0) continue;

        double minGsbFront = 1e30;
        double minGsbSide = 1e30;
        double minGsbRear = 1e30;
        bool hasGsbFront = false;
        bool hasGsbSide = false;
        bool hasGsbRear = false;

        const int32_t ln = lot.vertCount;
        const int32_t lo = lot.vertOffset;

        for (int32_t bi = 0; bi < spatialBldCount; ++bi) {
            const BldSpatialDesc& bld = spatialBlds[bi];
            if (bld.maxX < lot.minX - 1e-4f || bld.minX > lot.maxX + 1e-4f ||
                bld.maxZ < lot.minZ - 1e-4f || bld.minZ > lot.maxZ + 1e-4f) {
                continue;
            }

            int32_t insideCount = 0;
            for (int32_t k = 0; k < bld.vertCount; ++k) {
                const double vx = static_cast<double>(spatialBldVerts[(bld.vertOffset + k) * 2 + 0]);
                const double vz = static_cast<double>(spatialBldVerts[(bld.vertOffset + k) * 2 + 1]);
                if (isPointInFlatPoly(vx, vz, spatialLotVerts, lo, ln)) {
                    insideCount++;
                }
            }
            const bool centerInside = isPointInFlatPoly(
                static_cast<double>(bld.cx),
                static_cast<double>(bld.cz),
                spatialLotVerts,
                lo,
                ln
            );
            if (insideCount == 0 && !centerInside) continue;

            if (spatialMatchCount >= MAX_SPATIAL_MATCHES) {
                return -1;
            }

            uint8_t oobFlag = 0;
            if (insideCount < bld.vertCount) {
                bool fallsIntoOtherLot = false;
                for (int32_t oi = 0; oi < spatialLotCount; ++oi) {
                    if (oi == li) continue;
                    const LotSpatialDesc& other = spatialLots[oi];
                    if (bld.maxX < other.minX - 1e-4f || bld.minX > other.maxX + 1e-4f ||
                        bld.maxZ < other.minZ - 1e-4f || bld.minZ > other.maxZ + 1e-4f) {
                        continue;
                    }
                    for (int32_t k = 0; k < bld.vertCount; ++k) {
                        const double vx = static_cast<double>(spatialBldVerts[(bld.vertOffset + k) * 2 + 0]);
                        const double vz = static_cast<double>(spatialBldVerts[(bld.vertOffset + k) * 2 + 1]);
                        if (isPointInFlatPoly(vx, vz, spatialLotVerts, other.vertOffset, other.vertCount)) {
                            fallsIntoOtherLot = true;
                            break;
                        }
                    }
                    if (fallsIntoOtherLot) break;
                }
                oobFlag = fallsIntoOtherLot ? 2 : 1;
            }

            spatialMatchBldIdx[spatialMatchCount] = bi;
            spatialMatchOobFlag[spatialMatchCount] = oobFlag;
            spatialMatchCount++;
            spatialLotMatchCount[li]++;

            spatialLotGroundArea[li] += bld.groundArea;
            spatialLotTotalFloorArea[li] += bld.totalFloorArea;
            if (bld.floorCount > spatialLotHighestFloor[li]) {
                spatialLotHighestFloor[li] = bld.floorCount;
            }

            auto evalEdgeDist = [&](int32_t eIdx) noexcept -> double {
                const int32_t i0 = (eIdx % ln + ln) % ln;
                const int32_t i1 = (i0 + 1) % ln;
                const double ax = static_cast<double>(spatialLotVerts[(lo + i0) * 2 + 0]);
                const double az = static_cast<double>(spatialLotVerts[(lo + i0) * 2 + 1]);
                const double bx = static_cast<double>(spatialLotVerts[(lo + i1) * 2 + 0]);
                const double bz = static_cast<double>(spatialLotVerts[(lo + i1) * 2 + 1]);
                return minDistPolyToSegExact(spatialBldVerts, bld.vertOffset, bld.vertCount, ax, az, bx, bz);
            };

            const double dFront = evalEdgeDist(lot.frontIdx);
            if (dFront < minGsbFront) {
                minGsbFront = dFront;
                hasGsbFront = true;
            }
            const double dRear = evalEdgeDist(lot.rearIdx);
            if (dRear < minGsbRear) {
                minGsbRear = dRear;
                hasGsbRear = true;
            }

            double dSide = 1e30;
            bool sideValid = false;
            if (lot.side0Idx >= 0) {
                dSide = evalEdgeDist(lot.side0Idx);
                sideValid = true;
            }
            if (lot.side1Idx >= 0) {
                const double dSide1 = evalEdgeDist(lot.side1Idx);
                if (!sideValid || dSide1 < dSide) {
                    dSide = dSide1;
                }
                sideValid = true;
            }
            if (sideValid && dSide < minGsbSide) {
                minGsbSide = dSide;
                hasGsbSide = true;
            }
        }

        if (spatialLotMatchCount[li] > 0) {
            if (hasGsbFront) spatialLotMinGsbFront[li] = static_cast<float>(minGsbFront);
            if (hasGsbSide) spatialLotMinGsbSide[li] = static_cast<float>(minGsbSide);
            if (hasGsbRear) spatialLotMinGsbRear[li] = static_cast<float>(minGsbRear);
        }
    }

    return spatialMatchCount;
}

} // namespace arscity::zoning
