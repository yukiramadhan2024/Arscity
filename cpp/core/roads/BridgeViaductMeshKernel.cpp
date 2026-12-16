#include "core/roads/BridgeViaductMeshKernel.hpp"

namespace arscity::roads {

using namespace arscity::math;

void BridgeViaductMeshKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    outPierCount = 0;
    for (int i = 0; i < BRIDGE_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t BridgeViaductMeshKernel::pushVertex(
    float px, float py, float pz, float nx, float ny, float nz,
    float u, float v, float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_BRIDGE_VERTS) return MAX_BRIDGE_VERTS - 1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    colors[idx * 3 + 0] = r;
    colors[idx * 3 + 1] = g;
    colors[idx * 3 + 2] = b;
    return idx;
}

void BridgeViaductMeshKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_BRIDGE_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

int32_t BridgeViaductMeshKernel::buildBridgeSuperstructure(
    int32_t sampleCount,
    float halfTotalWidth,
    float deckThick,
    float girderDepth,
    float pierSpacingM,
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    reset();
    const int32_t n = maxi(0, mini(MAX_BRIDGE_SAMPLES, sampleCount));
    if (n < 2) return 0;

    const float hw = maxf(2.0f, halfTotalWidth);
    const float dt = maxf(0.18f, deckThick);
    const float gd = maxf(0.35f, girderDepth);
    const float boxHW = maxf(1.2f, hw * 0.65f);

    // Range 0: Continuous structural concrete box girder & soffit under bridge spans
    rangeStart[0] = outIndexCount;
    int32_t runStart = -1;
    for (int32_t i = 0; i <= n; ++i) {
        const bool isBr = (i < n) && (sampleIsBridge[i] != 0);
        if (isBr && runStart < 0) {
            runStart = i;
        } else if (!isBr && runStart >= 0) {
            const int32_t runEnd = i - 1;
            if (runEnd > runStart) {
                const uint32_t base = static_cast<uint32_t>(outVertCount);
                const float spanLen = maxf(1.0f, sampleDist[runEnd] - sampleDist[runStart]);
                for (int32_t k = runStart; k <= runEnd; ++k) {
                    const float tSpan = (sampleDist[k] - sampleDist[runStart]) / spanLen;
                    // Parabolic haunch depth peaking gently over piers / tapering at midspan
                    const float archHaunch = 1.0f + 0.35f * (1.0f - sinf_det(tSpan * PI));
                    const float deckY = sampleY[k] - dt;
                    const float soffitY = deckY - gd * archHaunch;
                    const float nx = sampleNormX[k], nz = sampleNormZ[k];
                    const float vUV = sampleDist[k] * 0.25f;

                    // 4 corners per cross-section: 0=TopLeft, 1=BotLeft, 2=BotRight, 3=TopRight
                    pushVertex(sampleX[k] - nx * hw,    deckY,   sampleZ[k] - nz * hw,    -nx, -0.2f, -nz, 0.0f, vUV, 0.86f, 0.88f, 0.90f);
                    pushVertex(sampleX[k] - nx * boxHW, soffitY, sampleZ[k] - nz * boxHW, -nx, -0.6f, -nz, 0.25f, vUV, 0.72f, 0.75f, 0.78f);
                    pushVertex(sampleX[k] + nx * boxHW, soffitY, sampleZ[k] + nz * boxHW,  nx, -0.6f,  nz, 0.75f, vUV, 0.72f, 0.75f, 0.78f);
                    pushVertex(sampleX[k] + nx * hw,    deckY,   sampleZ[k] + nz * hw,     nx, -0.2f,  nz, 1.0f, vUV, 0.86f, 0.88f, 0.90f);
                }
                const int32_t segs = runEnd - runStart;
                for (int32_t s = 0; s < segs; ++s) {
                    const uint32_t c0 = base + static_cast<uint32_t>(s * 4);
                    const uint32_t c1 = c0 + 4;
                    // Left web
                    pushTri(c0 + 0, c1 + 0, c0 + 1);
                    pushTri(c0 + 1, c1 + 0, c1 + 1);
                    // Bottom soffit
                    pushTri(c0 + 1, c1 + 1, c0 + 2);
                    pushTri(c0 + 2, c1 + 1, c1 + 2);
                    // Right web
                    pushTri(c0 + 2, c1 + 2, c0 + 3);
                    pushTri(c0 + 3, c1 + 2, c1 + 3);
                }
            }
            runStart = -1;
        }
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Grounded cylindrical concrete bridge piers reaching terrain seabed - 2.5m
    rangeStart[1] = outIndexCount;
    const float pierRadius = clampf(hw * 0.14f, 0.32f, 0.65f);
    const float safePierSpacing = maxf(10.0f, pierSpacingM);
    float lastPierDist = -1e9f;

    auto emitPierAt = [&](float px, float pz, float topY, float bedY) noexcept {
        const float h = topY - bedY;
        if (h <= 0.4f) return;
        const int32_t segs = 12;
        const float rTop = pierRadius;
        const float rBot = pierRadius * 1.18f;
        const float slopeY = (rBot - rTop) / h;
        const uint32_t sBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= segs; ++i) {
            const float u = static_cast<float>(i) / static_cast<float>(segs);
            const float theta = u * TWO_PI;
            const float st = sinf_det(theta), ct = cosf_det(theta);
            const float nl = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
            pushVertex(px + rTop * st, topY, pz + rTop * ct, st / nl, slopeY / nl, ct / nl, u, h * 0.25f, 0.88f, 0.90f, 0.92f);
            pushVertex(px + rBot * st, bedY, pz + rBot * ct, st / nl, slopeY / nl, ct / nl, u, 0.0f,      0.74f, 0.77f, 0.80f);
        }
        for (int32_t i = 0; i < segs; ++i) {
            const uint32_t t0 = sBase + static_cast<uint32_t>(i * 2);
            pushTri(t0, t0 + 1, t0 + 2);
            pushTri(t0 + 1, t0 + 3, t0 + 2);
        }
        outPierCount++;
    };

    for (int32_t i = 1; i < n - 1; ++i) {
        if (!sampleIsBridge[i]) continue;
        if (sampleDist[i] - lastPierDist < safePierSpacing) continue;
        lastPierDist = sampleDist[i];

        const float latOffs[2] = {-hw * 0.52f, hw * 0.52f};
        const int32_t pairCount = (hw >= 6.5f) ? 2 : 1;
        for (int32_t p = 0; p < pairCount; ++p) {
            const float off = (pairCount == 1) ? 0.0f : latOffs[p];
            const float px = sampleX[i] + sampleNormX[i] * off;
            const float pz = sampleZ[i] + sampleNormZ[i] * off;
            const float topY = sampleY[i] - dt - gd * 0.8f;
            const float groundY = (terrain && terrain->hasHeightfield) ? terrain->getHeightAt(px, pz) : -3.5f;
            const float bedY = groundY - 2.5f;
            emitPierAt(px, pz, topY, bedY);
        }
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Twin Jersey concrete safety parapets along bridge outer edges
    rangeStart[2] = outIndexCount;
    runStart = -1;
    for (int32_t i = 0; i <= n; ++i) {
        const bool isBr = (i < n) && (sampleIsBridge[i] != 0);
        if (isBr && runStart < 0) runStart = i;
        else if (!isBr && runStart >= 0) {
            const int32_t runEnd = i - 1;
            if (runEnd > runStart) {
                for (int side = -1; side <= 1; side += 2) {
                    const float sf = static_cast<float>(side);
                    const uint32_t bBase = static_cast<uint32_t>(outVertCount);
                    const float railH = 0.88f;
                    const float latCenter = hw - 0.12f;
                    for (int32_t k = runStart; k <= runEnd; ++k) {
                        const float y0 = sampleY[k];
                        const float y1 = y0 + railH;
                        const float rx = sampleX[k] + sf * sampleNormX[k] * latCenter;
                        const float rz = sampleZ[k] + sf * sampleNormZ[k] * latCenter;
                        const float vUV = sampleDist[k] * 0.35f;
                        pushVertex(rx, y0, rz, sf * sampleNormX[k], 0.0f, sf * sampleNormZ[k], 0.0f, vUV, 0.86f, 0.88f, 0.92f);
                        pushVertex(rx, y1, rz, sf * sampleNormX[k], 0.2f, sf * sampleNormZ[k], 1.0f, vUV, 0.94f, 0.96f, 0.98f);
                    }
                    const int32_t segs = runEnd - runStart;
                    for (int32_t s = 0; s < segs; ++s) {
                        const uint32_t r0 = bBase + static_cast<uint32_t>(s * 2);
                        const uint32_t r1 = r0 + 2;
                        pushTri(r0, r0 + 1, r1);
                        pushTri(r0 + 1, r1 + 1, r1);
                    }
                }
            }
            runStart = -1;
        }
    }
    rangeCount[2] = outIndexCount - rangeStart[2];
    return outIndexCount;
}

} // namespace arscity::roads
