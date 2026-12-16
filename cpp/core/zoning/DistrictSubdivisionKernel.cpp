#include "core/zoning/DistrictSubdivisionKernel.hpp"

namespace arscity::zoning {

using namespace arscity::math;

void DistrictSubdivisionKernel::reset() noexcept {
    outRoadCount = 0;
    outCulDeSacCount = 0;
    outCulDeSacX = 0.0f;
    outCulDeSacZ = 0.0f;
    outCulDeSacRadius = 7.5f;
    outLotCount = 0;
    outFenceCount = 0;
    outParkCx = 0.0f;
    outParkCz = 0.0f;
    outParkRadius = 0.0f;
}

int32_t DistrictSubdivisionKernel::pointInPolygon(float px, float pz, int32_t polyVerts) const noexcept {
    const int32_t n = maxi(0, mini(MAX_DIST_POLY, polyVerts));
    if (n < 3) return 0;
    bool inside = false;
    for (int32_t i = 0, j = n - 1; i < n; j = i++) {
        const float xi = polyX[i], zi = polyZ[i];
        const float xj = polyX[j], zj = polyZ[j];
        if (((zi > pz) != (zj > pz)) &&
            (px < (xj - xi) * (pz - zi) / ((zj - zi) + (absf(zj - zi) < 1e-6f ? 1e-6f : 0.0f)) + xi)) {
            inside = !inside;
        }
    }
    return inside ? 1 : 0;
}

void DistrictSubdivisionKernel::addRoadSegment(float ax, float az, float bx, float bz, uint8_t isPed) noexcept {
    if (outRoadCount >= MAX_DIST_ROADS) return;
    if (hypot2f(bx - ax, bz - az) < 1.5f) return;
    const int32_t slot = outRoadCount++;
    roadAx[slot] = ax; roadAz[slot] = az;
    roadBx[slot] = bx; roadBz[slot] = bz;
    roadIsPedestrian[slot] = isPed;
}

void DistrictSubdivisionKernel::addDeduplicatedFence(float ax, float az, float bx, float bz) noexcept {
    if (outFenceCount >= MAX_DIST_FENCES) return;
    if (hypot2f(bx - ax, bz - az) < 0.25f) return;

    // Deduplicate shared parcel fence edges within 0.35m tolerance regardless of direction
    constexpr float TOL2 = 0.35f * 0.35f;
    for (int32_t i = 0; i < outFenceCount; ++i) {
        const float fx0 = fenceAx[i], fz0 = fenceAz[i];
        const float fx1 = fenceBx[i], fz1 = fenceBz[i];
        const float dSame = (ax - fx0) * (ax - fx0) + (az - fz0) * (az - fz0) +
                            (bx - fx1) * (bx - fx1) + (bz - fz1) * (bz - fz1);
        const float dFlip = (ax - fx1) * (ax - fx1) + (az - fz1) * (az - fz1) +
                            (bx - fx0) * (bx - fx0) + (bz - fz0) * (bz - fz0);
        if (dSame <= TOL2 * 2.0f || dFlip <= TOL2 * 2.0f) return;
    }

    const int32_t slot = outFenceCount++;
    fenceAx[slot] = ax; fenceAz[slot] = az;
    fenceBx[slot] = bx; fenceBz[slot] = bz;
}

void DistrictSubdivisionKernel::emitLotsAlongRoad(
    float ax, float az, float bx, float bz,
    int32_t polyVerts, float halfRoadW, float frontage, float depth,
    float kdbTarget, float kdhTarget, float parkArea
) noexcept {
    const float dx = bx - ax, dz = bz - az;
    const float segLen = hypot2f(dx, dz);
    if (segLen < frontage) return;

    const float tx = dx / segLen, tz = dz / segLen;
    const float nx = -tz, nz = tx;
    const float yaw = -atan2f_det(dz, dx);

    const int32_t countAlong = static_cast<int32_t>(floorf_fast((segLen - 2.0f) / frontage));
    const float startOffset = (segLen - static_cast<float>(countAlong) * frontage) * 0.5f;

    for (int32_t i = 0; i < countAlong; ++i) {
        const float sMid = startOffset + (static_cast<float>(i) + 0.5f) * frontage;
        const float baseX = ax + tx * sMid;
        const float baseZ = az + tz * sMid;

        for (int side = -1; side <= 1; side += 2) {
            if (outLotCount >= MAX_DIST_LOTS) return;
            const float sf = static_cast<float>(side);
            const float centerDist = halfRoadW + 1.2f + depth * 0.5f;
            const float cx = baseX + nx * sf * centerDist;
            const float cz = baseZ + nz * sf * centerDist;

            // Verify all 4 corners lie strictly inside the concave/convex district polygon
            const float hw = frontage * 0.48f, hd = depth * 0.48f;
            const float c0x = cx + tx * hw + nx * sf * hd, c0z = cz + tz * hw + nz * sf * hd;
            const float c1x = cx - tx * hw + nx * sf * hd, c1z = cz - tz * hw + nz * sf * hd;
            const float c2x = cx - tx * hw - nx * sf * hd, c2z = cz - tz * hw - nz * sf * hd;
            const float c3x = cx + tx * hw - nx * sf * hd, c3z = cz + tz * hw - nz * sf * hd;
            if (!pointInPolygon(cx, cz, polyVerts) ||
                !pointInPolygon(c0x, c0z, polyVerts) || !pointInPolygon(c1x, c1z, polyVerts) ||
                !pointInPolygon(c2x, c2z, polyVerts) || !pointInPolygon(c3x, c3z, polyVerts)) {
                continue;
            }

            // Ensure non-overlapping lot separation
            bool overlaps = false;
            const float minSep = minf(frontage, depth) * 0.72f;
            for (int32_t k = 0; k < outLotCount; ++k) {
                if (hypot2f(lotCx[k] - cx, lotCz[k] - cz) < minSep) {
                    overlaps = true;
                    break;
                }
            }
            if (overlaps) continue;

            const int32_t slot = outLotCount++;
            lotCx[slot] = cx;
            lotCz[slot] = cz;
            lotW[slot] = frontage * 0.96f;
            lotD[slot] = depth * 0.94f;
            lotYaw[slot] = (side > 0) ? yaw : (yaw + PI);
            lotKdbPct[slot] = kdbTarget;
            lotKdhPct[slot] = kdhTarget;
            lotParkAreaM2[slot] = parkArea;

            // Emit 3 perimeter fence lines (left, back, right — keeping street frontage open!)
            addDeduplicatedFence(c1x, c1z, c0x, c0z); // back
            addDeduplicatedFence(c2x, c2z, c1x, c1z); // left side
            addDeduplicatedFence(c0x, c0z, c3x, c3z); // right side
        }
    }
}

int32_t DistrictSubdivisionKernel::subdivideDistrict(
    int32_t polyVerts,
    int32_t patternMode,
    int32_t densityMode,
    int32_t parkingPolicy,
    float roadWidth
) noexcept {
    reset();
    const int32_t n = maxi(3, mini(MAX_DIST_POLY, polyVerts));
    const float rW = clampf(roadWidth, 4.0f, 20.0f);
    const float halfRW = rW * 0.5f;

    // Density dimensions & KDB/KDH targets matching City Lots standards
    float frontage = 13.5f, lotDepth = 16.0f;
    float kdb = 54.0f, kdh = 28.0f, parkArea = 15.0f;
    if (densityMode == DENSITY_COMPACT) {
        frontage = 8.0f; lotDepth = 12.5f;
        kdb = 70.0f; kdh = 16.0f;
    } else if (densityMode == DENSITY_SPACIOUS) {
        frontage = 20.0f; lotDepth = 22.0f;
        kdb = 38.0f; kdh = 44.0f;
    }

    // Parking policy modifiers
    if (parkingPolicy == PARKING_NONE) {
        parkArea = 0.0f;
        kdh = minf(60.0f, kdh + 6.0f);
    } else if (parkingPolicy == PARKING_GENEROUS) {
        parkArea = 38.0f;
        kdb = maxf(25.0f, kdb - 4.0f);
        kdh = maxf(12.0f, kdh - 4.0f);
    }

    float minX = 1e9f, maxX = -1e9f, minZ = 1e9f, maxZ = -1e9f;
    float cenX = 0.0f, cenZ = 0.0f;
    for (int32_t i = 0; i < n; ++i) {
        if (polyX[i] < minX) minX = polyX[i]; if (polyX[i] > maxX) maxX = polyX[i];
        if (polyZ[i] < minZ) minZ = polyZ[i]; if (polyZ[i] > maxZ) maxZ = polyZ[i];
        cenX += polyX[i]; cenZ += polyZ[i];
    }
    cenX /= static_cast<float>(n);
    cenZ /= static_cast<float>(n);
    const float spanX = maxX - minX, spanZ = maxZ - minZ;

    auto clipRayHorizontal = [&](float zLine, float& outX0, float& outX1) noexcept -> bool {
        float xs[64];
        int32_t cnt = 0;
        for (int32_t i = 0; i < n; ++i) {
            const int32_t j = (i + 1) % n;
            const float x0 = polyX[i], z0 = polyZ[i], x1 = polyX[j], z1 = polyZ[j];
            if ((z0 <= zLine && z1 > zLine) || (z1 <= zLine && z0 > zLine)) {
                const float t = (zLine - z0) / (z1 - z0);
                if (cnt < 64) xs[cnt++] = x0 + t * (x1 - x0);
            }
        }
        if (cnt < 2) return false;
        // Sort ascending
        for (int32_t i = 0; i < cnt - 1; ++i) {
            for (int32_t j = i + 1; j < cnt; ++j) {
                if (xs[j] < xs[i]) { float tmp = xs[i]; xs[i] = xs[j]; xs[j] = tmp; }
            }
        }
        outX0 = xs[0] + 3.0f;
        outX1 = xs[1] - 3.0f;
        return (outX1 - outX0) > 10.0f;
    };

    if (patternMode == PATTERN_SUPERBLOCK) {
        // Superblock: perimeter loop road inside inset polygon + central park + pedestrian walkways (0 cul-de-sacs)
        const float insetPx[4] = {minX + 12.0f, maxX - 12.0f, maxX - 12.0f, minX + 12.0f};
        const float insetPz[4] = {minZ + 12.0f, minZ + 12.0f, maxZ - 12.0f, maxZ - 12.0f};
        for (int i = 0; i < 4; ++i) {
            const int ni = (i + 1) % 4;
            if (pointInPolygon(insetPx[i], insetPz[i], n) && pointInPolygon(insetPx[ni], insetPz[ni], n)) {
                addRoadSegment(insetPx[i], insetPz[i], insetPx[ni], insetPz[ni], 0);
            }
        }
        outParkCx = cenX;
        outParkCz = cenZ;
        outParkRadius = minf(spanX, spanZ) * 0.22f;
        addRoadSegment(minX + 12.0f, cenZ, maxX - 12.0f, cenZ, 1);
        addRoadSegment(cenX, minZ + 12.0f, cenX, maxZ - 12.0f, 1);
    } else if (patternMode == PATTERN_CUL_DE_SAC) {
        // Cul-De-Sac: single central spine stem terminating at EXACTLY ONE 7.5m turnaround bulb!
        float xA, xB;
        if (clipRayHorizontal(cenZ, xA, xB)) {
            const float endX = maxf(xA + 10.0f, xB - 9.0f);
            addRoadSegment(xA, cenZ, endX, cenZ, 0);
            outCulDeSacCount = 1;
            outCulDeSacX = endX;
            outCulDeSacZ = cenZ;
            outCulDeSacRadius = 7.5f;
        }
    } else if (patternMode == PATTERN_CURVY) {
        // Curvy Organic Boulevard: sinusoidal spine with 0 cul-de-sacs
        const float stepZ = rW + lotDepth * 2.0f + 4.0f;
        const int32_t bands = maxi(1, mini(6, static_cast<int32_t>(floorf_fast(spanZ / maxf(18.0f, stepZ)))));
        for (int32_t b = 0; b < bands; ++b) {
            const float bz = minZ + (static_cast<float>(b) + 0.5f) * (spanZ / static_cast<float>(bands));
            float xA, xB;
            if (!clipRayHorizontal(bz, xA, xB)) continue;
            const int32_t subSegs = 6;
            const float amp = minf(5.5f, (spanZ / static_cast<float>(bands)) * 0.14f);
            for (int32_t s = 0; s < subSegs; ++s) {
                const float t0 = static_cast<float>(s) / static_cast<float>(subSegs);
                const float t1 = static_cast<float>(s + 1) / static_cast<float>(subSegs);
                const float px0 = lerpf(xA, xB, t0);
                const float pz0 = bz + sinf_det(t0 * PI * 2.0f) * amp;
                const float px1 = lerpf(xA, xB, t1);
                const float pz1 = bz + sinf_det(t1 * PI * 2.0f) * amp;
                if (pointInPolygon(px0, pz0, n) && pointInPolygon(px1, pz1, n)) {
                    addRoadSegment(px0, pz0, px1, pz1, 0);
                }
            }
        }
    } else {
        // PATTERN_GRID: orthogonal street grid clipped cleanly inside concave/convex polygon, 0 cul-de-sacs
        const float stepZ = rW + lotDepth * 2.0f + 4.0f;
        const int32_t rows = maxi(1, mini(8, static_cast<int32_t>(floorf_fast(spanZ / maxf(16.0f, stepZ)))));
        for (int32_t r = 0; r < rows; ++r) {
            const float rz = minZ + (static_cast<float>(r) + 0.5f) * (spanZ / static_cast<float>(rows));
            float xA, xB;
            if (clipRayHorizontal(rz, xA, xB)) {
                addRoadSegment(xA, rz, xB, rz, 0);
            }
        }
    }

    // Pack contiguous non-overlapping lots & deduplicated fences along all non-pedestrian roads
    for (int32_t r = 0; r < outRoadCount; ++r) {
        if (roadIsPedestrian[r]) continue;
        emitLotsAlongRoad(
            roadAx[r], roadAz[r], roadBx[r], roadBz[r],
            n, halfRW, frontage, lotDepth, kdb, kdh, parkArea
        );
    }

    return outLotCount;
}

} // namespace arscity::zoning
