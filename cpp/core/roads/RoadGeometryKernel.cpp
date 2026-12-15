#include "core/roads/RoadGeometryKernel.hpp"

namespace arscity::roads {

using namespace arscity::math;

int32_t RoadGeometryKernel::computeBridgeAndRampProfile(
    int32_t count,
    float abutmentRampLengthM
) noexcept {
    if (count < 0) count = 0;
    if (count > MAX_ROAD_SAMPLES) count = MAX_ROAD_SAMPLES;
    sampleCount = count;
    hasBridge = 0;
    spanCount = 0;

    if (count == 0) return 0;

    for (int32_t i = 0; i < count; ++i) {
        effectiveGroundY[i] = rawGroundY[i];
        isBridgeSample[i] = 0;
        isAbutmentSample[i] = 0;
        rampBlendFactor[i] = 0.0f;
    }

    int32_t idx = 0;
    while (idx < count) {
        if (rawGroundY[idx] < -0.20f) {
            hasBridge = 1;
            const int32_t runStart = idx;
            while (idx < count && rawGroundY[idx] < -0.20f) {
                isBridgeSample[idx] = 1;
                ++idx;
            }
            const int32_t runEnd = idx - 1;
            const float leftSrcY = runStart > 0 ? rawGroundY[runStart - 1] : rawGroundY[runStart];
            const float rightSrcY = runEnd < count - 1 ? rawGroundY[runEnd + 1] : rawGroundY[runEnd];
            const float leftDeckY = maxf(0.28f, leftSrcY);
            const float rightDeckY = maxf(0.28f, rightSrcY);
            const int32_t spanLen = maxi(1, runEnd - runStart + 2);
            const float invSpanLen = 1.0f / static_cast<float>(spanLen);

            for (int32_t k = runStart; k <= runEnd; ++k) {
                const float spanT = static_cast<float>(k - runStart + 1) * invSpanLen;
                effectiveGroundY[k] = maxf(0.28f, lerpf(leftDeckY, rightDeckY, spanT));
            }

            if (spanCount < MAX_BRIDGE_SPANS) {
                spans[spanCount++] = {runStart, runEnd, leftDeckY, rightDeckY};
            }
        } else {
            ++idx;
        }
    }

    if (hasBridge && abutmentRampLengthM > 0.0f) {
        for (int32_t i = 0; i < count; ++i) {
            weightSum[i] = 0.0f;
            targetYSum[i] = 0.0f;
        }

        const float invRampLen = 1.0f / abutmentRampLengthM;
        for (int32_t s = 0; s < spanCount; ++s) {
            const BridgeSpan& sp = spans[s];
            const float leftAbutDist = distances[sp.runStart];
            const float rightAbutDist = distances[sp.runEnd];

            for (int32_t i = 0; i < count; ++i) {
                if (isBridgeSample[i]) continue;
                const float d = distances[i];
                float distFromAbut = 1e9f;
                float deckY = sp.leftDeckY;

                if (i < sp.runStart) {
                    distFromAbut = leftAbutDist - d;
                    deckY = sp.leftDeckY;
                } else if (i > sp.runEnd) {
                    distFromAbut = d - rightAbutDist;
                    deckY = sp.rightDeckY;
                } else {
                    continue;
                }

                if (distFromAbut > 0.0f && distFromAbut <= abutmentRampLengthM) {
                    const float u = clampf(1.0f - distFromAbut * invRampLen, 0.0f, 1.0f);
                    // Cubic Hermite smoothstep (C1 zero-slope blend at land boundary and deck abutment)
                    const float smooth = u * u * (3.0f - 2.0f * u);
                    if (smooth > 0.001f) {
                        isAbutmentSample[i] = 1;
                        weightSum[i] += smooth;
                        targetYSum[i] += smooth * deckY;
                        if (smooth > rampBlendFactor[i]) {
                            rampBlendFactor[i] = smooth;
                        }
                    }
                }
            }
        }

        for (int32_t i = 0; i < count; ++i) {
            if (weightSum[i] > 0.0f) {
                const float blendedDeckY = targetYSum[i] / weightSum[i];
                effectiveGroundY[i] = lerpf(rawGroundY[i], blendedDeckY, rampBlendFactor[i]);
            }
        }
    }

    return hasBridge;
}

int32_t RoadGeometryKernel::tessellateCarriagewayRibbon(
    const arscity::terrain::TerrainKernel* terrain,
    float p0x, float p0z,
    float p1x, float p1z,
    float p2x, float p2z,
    float p3x, float p3z,
    float roadWidth,
    int32_t requestedSegments,
    float abutmentRampLengthM,
    int32_t hasStartJunction,
    float startJunctionY,
    int32_t hasEndJunction,
    float endJunctionY
) noexcept {
    int32_t segments = requestedSegments;
    if (segments <= 0) {
        const float chord = hypot2f(p3x - p0x, p3z - p0z);
        const float ctrl = hypot2f(p1x - p0x, p1z - p0z) + hypot2f(p2x - p1x, p2z - p1z) + hypot2f(p3x - p2x, p3z - p2z);
        const float approxLen = 0.5f * (chord + ctrl);
        segments = static_cast<int32_t>(floorf_fast(approxLen / 1.25f));
        if (segments < 8) segments = 8;
    }
    if (segments < 2) segments = 2;
    if (segments > MAX_ROAD_SAMPLES - 1) segments = MAX_ROAD_SAMPLES - 1;

    const int32_t count = segments + 1;
    const Vec3 b0{p0x, 0.0f, p0z};
    const Vec3 b1{p1x, 0.0f, p1z};
    const Vec3 b2{p2x, 0.0f, p2z};
    const Vec3 b3{p3x, 0.0f, p3z};

    const float invSeg = 1.0f / static_cast<float>(segments);
    distances[0] = 0.0f;
    for (int32_t i = 0; i <= segments; ++i) {
        const float t = static_cast<float>(i) * invSeg;
        const Vec3 pt = sampleCubicBezier(b0, b1, b2, b3, t);
        centerX[i] = pt.x;
        centerZ[i] = pt.z;
        if (i > 0) {
            distances[i] = distances[i - 1] + hypot2f(centerX[i] - centerX[i - 1], centerZ[i] - centerZ[i - 1]);
        }
    }
    totalArcLen = maxf(0.001f, distances[segments]);

    for (int32_t i = 0; i <= segments; ++i) {
        const float t = static_cast<float>(i) * invSeg;
        const Vec3 ptNext = sampleCubicBezier(b0, b1, b2, b3, minf(1.0f, t + 0.005f));
        const Vec3 ptPrev = sampleCubicBezier(b0, b1, b2, b3, maxf(0.0f, t - 0.005f));
        float tx = ptNext.x - ptPrev.x;
        float tz = ptNext.z - ptPrev.z;
        const float lenSq = tx * tx + tz * tz;
        if (lenSq > 1e-8f) {
            const float invL = 1.0f / sqrtf_fast(lenSq);
            tx *= invL;
            tz *= invL;
        } else {
            tx = 0.0f;
            tz = 1.0f;
        }
        tanX[i] = tx;
        tanZ[i] = tz;
        // Lateral normal matching RoadGeometryBuilder.ts: (-tan.z, 0, tan.x)
        normX[i] = -tz;
        normZ[i] = tx;

        rawGroundY[i] = terrain ? terrain->getDesignHeightAt(centerX[i], centerZ[i]) : 0.0f;
    }

    computeBridgeAndRampProfile(count, abutmentRampLengthM);

    const float halfW = maxf(0.5f, roadWidth * 0.5f);
    const float crossOffsets[5] = {-halfW, -0.5f * halfW, 0.0f, 0.5f * halfW, halfW};

    for (int32_t i = 0; i <= segments; ++i) {
        if (isBridgeSample[i] || !terrain) {
            rawMinRoadY[i] = effectiveGroundY[i] + 0.10f;
        } else {
            float maxCrossY = isAbutmentSample[i]
                ? effectiveGroundY[i]
                : terrain->getMaxDesignOrPhysHeightAt(centerX[i], centerZ[i]);
            for (int32_t k = 0; k < 5; ++k) {
                const float off = crossOffsets[k];
                const float h = terrain->getMaxDesignOrPhysHeightAt(
                    centerX[i] + normX[i] * off,
                    centerZ[i] + normZ[i] * off
                );
                if (h > maxCrossY) maxCrossY = h;
            }
            rawMinRoadY[i] = maxCrossY + 0.10f;
        }
    }

    if (hasStartJunction && !isBridgeSample[0]) {
        rawMinRoadY[0] = maxf(rawMinRoadY[0], startJunctionY);
    }
    if (hasEndJunction && !isBridgeSample[segments]) {
        rawMinRoadY[segments] = maxf(rawMinRoadY[segments], endJunctionY);
    }

    for (int32_t i = 0; i <= segments; ++i) {
        roadBaseY[i] = rawMinRoadY[i];
    }

    // Upward-only 3-pass longitudinal moving average so road crests never sink into hills
    for (int32_t pass = 0; pass < 3; ++pass) {
        for (int32_t i = 0; i <= segments; ++i) {
            smoothTmpY[i] = roadBaseY[i];
        }
        for (int32_t i = 1; i < segments; ++i) {
            if (isBridgeSample[i]) continue;
            const float avg = (smoothTmpY[i - 1] + smoothTmpY[i] + smoothTmpY[i + 1]) * 0.33333334f;
            roadBaseY[i] = maxf(avg, rawMinRoadY[i]);
        }
    }

    // Write carriageway ribbon positions & UVs identically to RoadGeometryBuilder.ts
    for (int32_t i = 0; i <= segments; ++i) {
        const float cx = centerX[i];
        const float cz = centerZ[i];
        const float nx = normX[i] * halfW;
        const float nz = normZ[i] * halfW;
        const float y = roadBaseY[i];
        const float vCoord = distances[i] * 0.25f;

        const int32_t baseVert = i * 2;
        ribbonPositions[baseVert * 3 + 0] = cx - nx;
        ribbonPositions[baseVert * 3 + 1] = y;
        ribbonPositions[baseVert * 3 + 2] = cz - nz;
        ribbonUvs[baseVert * 2 + 0] = 0.0f;
        ribbonUvs[baseVert * 2 + 1] = vCoord;

        const int32_t rightVert = baseVert + 1;
        ribbonPositions[rightVert * 3 + 0] = cx + nx;
        ribbonPositions[rightVert * 3 + 1] = y;
        ribbonPositions[rightVert * 3 + 2] = cz + nz;
        ribbonUvs[rightVert * 2 + 0] = 1.0f;
        ribbonUvs[rightVert * 2 + 1] = vCoord;
    }

    ribbonVertCount = count * 2;
    return ribbonVertCount;
}

} // namespace arscity::roads
