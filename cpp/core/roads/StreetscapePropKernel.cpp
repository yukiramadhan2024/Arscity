#include "core/roads/StreetscapePropKernel.hpp"

namespace arscity::roads {

using namespace arscity::math;

void StreetscapePropKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int i = 0; i < PROP_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t StreetscapePropKernel::pushVertex(float px, float py, float pz, float nx, float ny, float nz, float u, float v) noexcept {
    if (outVertCount >= MAX_PROP_VERTS) return MAX_PROP_VERTS - 1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    return idx;
}

void StreetscapePropKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_PROP_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void StreetscapePropKernel::appendBox(float w, float h, float d, float cx, float cy, float cz, float uvScale) noexcept {
    const float hx = w * 0.5f, hy = h * 0.5f, hz = d * 0.5f;
    const float invUv = (uvScale > 1e-4f) ? (1.0f / uvScale) : 1.0f;
    struct FaceDef { float n[3]; float p[4][3]; int axis; };
    const FaceDef faces[6] = {
        {{0, 0, 1},  {{-hx, -hy, hz}, {hx, -hy, hz}, {hx, hy, hz}, {-hx, hy, hz}}, 2},
        {{0, 0, -1}, {{hx, -hy, -hz}, {-hx, -hy, -hz}, {-hx, hy, -hz}, {hx, hy, -hz}}, 2},
        {{1, 0, 0},  {{hx, -hy, hz}, {hx, -hy, -hz}, {hx, hy, -hz}, {hx, hy, hz}}, 0},
        {{-1, 0, 0}, {{-hx, -hy, -hz}, {-hx, -hy, hz}, {-hx, hy, hz}, {-hx, hy, -hz}}, 0},
        {{0, 1, 0},  {{-hx, hy, hz}, {hx, hy, hz}, {hx, hy, -hz}, {-hx, hy, -hz}}, 1},
        {{0, -1, 0}, {{-hx, -hy, -hz}, {hx, -hy, -hz}, {hx, -hy, hz}, {-hx, -hy, hz}}, 1},
    };
    for (int f = 0; f < 6; ++f) {
        if (outVertCount + 4 > MAX_PROP_VERTS || outIndexCount + 6 > MAX_PROP_INDICES) return;
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            const float wx = cx + faces[f].p[k][0];
            const float wy = cy + faces[f].p[k][1];
            const float wz = cz + faces[f].p[k][2];
            float u = wx * invUv, v = wy * invUv;
            if (faces[f].axis == 1) { u = wx * invUv; v = wz * invUv; }
            else if (faces[f].axis == 0) { u = wz * invUv; v = wy * invUv; }
            pushVertex(wx, wy, wz, faces[f].n[0], faces[f].n[1], faces[f].n[2], u, v);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void StreetscapePropKernel::appendCylinder(float rTop, float rBot, float h, int32_t segs, float cx, float cy, float cz) noexcept {
    if (segs < 6) segs = 6;
    const float halfH = h * 0.5f;
    const float slopeY = (rBot - rTop) / maxf(1e-4f, h);
    const uint32_t sideBase = static_cast<uint32_t>(outVertCount);

    for (int32_t i = 0; i <= segs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(segs);
        const float theta = u * TWO_PI;
        const float st = sinf_det(theta), ct = cosf_det(theta);
        const float nLen = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        pushVertex(cx + rTop * st, cy + halfH, cz + rTop * ct, st / nLen, slopeY / nLen, ct / nLen, u, 1.0f);
        pushVertex(cx + rBot * st, cy - halfH, cz + rBot * ct, st / nLen, slopeY / nLen, ct / nLen, u, 0.0f);
    }
    for (int32_t i = 0; i < segs; ++i) {
        const uint32_t t0 = sideBase + static_cast<uint32_t>(i * 2);
        pushTri(t0, t0 + 1, t0 + 2);
        pushTri(t0 + 1, t0 + 3, t0 + 2);
    }
    for (int cap = 0; cap < 2; ++cap) {
        const float r = (cap == 0) ? rTop : rBot;
        if (r <= 1e-5f) continue;
        const float yCap = (cap == 0) ? halfH : -halfH;
        const float nyCap = (cap == 0) ? 1.0f : -1.0f;
        const uint32_t cIdx = static_cast<uint32_t>(pushVertex(cx, cy + yCap, cz, 0.0f, nyCap, 0.0f, 0.5f, 0.5f));
        const uint32_t rBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= segs; ++i) {
            const float theta = (static_cast<float>(i) / static_cast<float>(segs)) * TWO_PI;
            const float st = sinf_det(theta), ct = cosf_det(theta);
            pushVertex(cx + r * st, cy + yCap, cz + r * ct, 0.0f, nyCap, 0.0f, 0.5f + 0.5f * st, 0.5f + 0.5f * ct);
        }
        for (int32_t i = 0; i < segs; ++i) {
            if (cap == 0) pushTri(cIdx, rBase + static_cast<uint32_t>(i), rBase + static_cast<uint32_t>(i + 1));
            else pushTri(cIdx, rBase + static_cast<uint32_t>(i + 1), rBase + static_cast<uint32_t>(i));
        }
    }
}

int32_t StreetscapePropKernel::buildPropGeometry(int32_t propType) noexcept {
    reset();

    if (propType == PROP_STREETLAMP_POLE) {
        // Range 0: Classical Heritage Green Cast-Iron Lamp Pole (maxY = 5.28m, zero rigid cones!)
        rangeStart[0] = outIndexCount;
        appendCylinder(0.24f, 0.32f, 0.60f, 8, 0.0f, 0.30f, 0.0f);
        appendCylinder(0.26f, 0.26f, 0.10f, 8, 0.0f, 0.65f, 0.0f);
        appendCylinder(0.09f, 0.15f, 4.40f, 8, 0.0f, 2.85f, 0.0f);
        appendCylinder(0.18f, 0.10f, 0.20f, 8, 0.0f, 5.05f, 0.0f);
        appendBox(0.08f, 0.08f, 1.05f, 0.0f, 5.20f, 0.50f, 1.0f);
        appendCylinder(0.16f, 0.28f, 0.08f, 8, 0.0f, 5.24f, 1.0f);
        appendBox(0.46f, 0.14f, 0.62f, 0.0f, 5.13f, 1.0f, 1.0f);
        rangeCount[0] = outIndexCount - rangeStart[0];

        // Range 1: Flat downward LED lens panel (Y = 5.04m, Z = 1.0m)
        rangeStart[1] = outIndexCount;
        appendBox(0.38f, 0.04f, 0.52f, 0.0f, 5.04f, 1.0f, 1.0f);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (propType == PROP_BOLLARD_POST) {
        rangeStart[0] = outIndexCount;
        appendCylinder(0.08f, 0.08f, 0.85f, 10, 0.0f, 0.425f, 0.0f);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendCylinder(0.072f, 0.072f, 0.15f, 10, 0.0f, 0.75f, 0.0f);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (propType == PROP_TEAK_BENCH) {
        // Range 0: Wood seat & backrest
        rangeStart[0] = outIndexCount;
        appendBox(1.60f, 0.06f, 0.45f, 0.0f, 0.45f,  0.0f, 1.0f);
        appendBox(1.60f, 0.35f, 0.05f, 0.0f, 0.72f, -0.20f, 1.0f);
        rangeCount[0] = outIndexCount - rangeStart[0];

        // Range 1: Cast-iron side leg frames
        rangeStart[1] = outIndexCount;
        appendBox(0.08f, 0.45f, 0.42f, -0.65f, 0.225f, 0.0f, 1.0f);
        appendBox(0.08f, 0.45f, 0.42f,  0.65f, 0.225f, 0.0f, 1.0f);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (propType == PROP_CURB_PLANTER) {
        // Range 0: Raised 4-wall concrete planter curb
        rangeStart[0] = outIndexCount;
        const float pitSize = 2.0f, curbT = 0.12f, curbH = 0.14f;
        appendBox(pitSize, curbH, curbT, 0.0f, curbH * 0.5f,  pitSize * 0.5f, 1.0f);
        appendBox(pitSize, curbH, curbT, 0.0f, curbH * 0.5f, -pitSize * 0.5f, 1.0f);
        appendBox(curbT, curbH, pitSize,  pitSize * 0.5f, curbH * 0.5f, 0.0f, 1.0f);
        appendBox(curbT, curbH, pitSize, -pitSize * 0.5f, curbH * 0.5f, 0.0f, 1.0f);
        rangeCount[0] = outIndexCount - rangeStart[0];

        // Range 1: Soil bed
        rangeStart[1] = outIndexCount;
        appendBox(1.80f, 0.02f, 1.80f, 0.0f, 0.01f, 0.0f, 1.0f);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (propType == PROP_DIRECTIONAL_SIGN) {
        rangeStart[0] = outIndexCount;
        appendCylinder(0.045f, 0.055f, 2.40f, 8, 0.0f, 1.20f, 0.0f);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendBox(0.85f, 0.42f, 0.04f, 0.0f, 2.15f, 0.0f, 1.0f);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else {
        // PROP_BRT_SHELTER_FRAME
        rangeStart[0] = outIndexCount;
        appendBox(4.40f, 0.14f, 1.80f, 0.0f, 0.07f, 0.0f, 2.0f);
        appendBox(0.14f, 2.55f, 0.14f, -1.85f, 1.35f, -0.68f, 1.0f);
        appendBox(0.14f, 2.55f, 0.14f,  1.85f, 1.35f, -0.68f, 1.0f);
        appendBox(3.80f, 1.75f, 0.08f,  0.0f,  1.10f, -0.72f, 2.0f);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendBox(4.60f, 0.16f, 2.10f, 0.0f, 2.65f, 0.08f, 2.0f);
        appendBox(2.60f, 0.42f, 0.45f, 0.0f, 0.35f, -0.35f, 1.0f);
        rangeCount[1] = outIndexCount - rangeStart[1];
    }

    return outIndexCount;
}

int32_t StreetscapePropKernel::solveCorridorPlacements(
    int32_t sampleCount,
    float lateralOffset,
    float spacingM,
    float startClearance,
    float endClearance,
    float sidewalkStep,
    int32_t bilateral
) noexcept {
    outPlaceCount = 0;
    const int32_t n = maxi(0, mini(MAX_PROP_SAMPLES, sampleCount));
    if (n < 2) return 0;

    const float totalLen = sampleDist[n - 1];
    const float usableEnd = totalLen - endClearance;
    if (usableEnd <= startClearance + 1.0f) return 0;

    const float safeSpacing = maxf(2.0f, spacingM);
    float nextTargetD = startClearance;

    for (int32_t i = 0; i < n; ++i) {
        const float d = sampleDist[i];
        if (d < startClearance || d > usableEnd) continue;
        if (sampleIsBridge[i]) continue;
        if (d < nextTargetD) continue;

        const float nx = sampleNormX[i];
        const float nz = sampleNormZ[i];
        const float baseY = sampleY[i] + sidewalkStep;
        const float yawRight = atan2f_det(-nx, -nz);

        if (outPlaceCount < MAX_PROP_SAMPLES) {
            const int32_t slot = outPlaceCount++;
            outPlaceX[slot] = sampleX[i] + nx * lateralOffset;
            outPlaceY[slot] = baseY;
            outPlaceZ[slot] = sampleZ[i] + nz * lateralOffset;
            outPlaceYaw[slot] = yawRight;
            outPlaceSide[slot] = 1;
        }
        if (bilateral && outPlaceCount < MAX_PROP_SAMPLES) {
            const float yawLeft = atan2f_det(nx, nz);
            const int32_t slot = outPlaceCount++;
            outPlaceX[slot] = sampleX[i] - nx * lateralOffset;
            outPlaceY[slot] = baseY;
            outPlaceZ[slot] = sampleZ[i] - nz * lateralOffset;
            outPlaceYaw[slot] = yawLeft;
            outPlaceSide[slot] = -1;
        }
        nextTargetD = d + safeSpacing;
    }

    return outPlaceCount;
}

} // namespace arscity::roads
