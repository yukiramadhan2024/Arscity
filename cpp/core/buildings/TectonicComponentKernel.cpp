#include "core/buildings/TectonicComponentKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

namespace {

inline void eulerXYZ(
    float x, float y, float z,
    float rx, float ry, float rz,
    float& ox, float& oy, float& oz
) noexcept {
    const float cx = cosf_det(rx), sx = sinf_det(rx);
    const float y1 = y * cx - z * sx;
    const float z1 = y * sx + z * cx;
    const float x1 = x;

    const float cy = cosf_det(ry), sy = sinf_det(ry);
    const float x2 = x1 * cy + z1 * sy;
    const float z2 = -x1 * sy + z1 * cy;
    const float y2 = y1;

    const float cz = cosf_det(rz), sz = sinf_det(rz);
    ox = x2 * cz - y2 * sz;
    oy = x2 * sz + y2 * cz;
    oz = z2;
}

} // namespace

void TectonicComponentKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int i = 0; i < TECT_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t TectonicComponentKernel::pushVertex(
    float px, float py, float pz,
    float nx, float ny, float nz,
    float u, float v,
    float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_TECT_VERTS) return MAX_TECT_VERTS - 1;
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

void TectonicComponentKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_TECT_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void TectonicComponentKernel::appendBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rx, float ry, float rz,
    float uvScale,
    int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening,
    uint32_t hexColor
) noexcept {
    const float cr = static_cast<float>((hexColor >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hexColor >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hexColor & 0xFF) / 255.0f;
    const float hx = w * 0.5f, hy = h * 0.5f, hz = d * 0.5f;
    const float invUv = (uvScale > 1e-4f) ? (1.0f / uvScale) : 0.333333f;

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
        if (outVertCount + 4 > MAX_TECT_VERTS || outIndexCount + 6 > MAX_TECT_INDICES) return;
        float tnx, tny, tnz;
        eulerXYZ(faces[f].n[0], faces[f].n[1], faces[f].n[2], rx, ry, rz, tnx, tny, tnz);
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            float tpx, tpy, tpz;
            eulerXYZ(faces[f].p[k][0], faces[f].p[k][1], faces[f].p[k][2], rx, ry, rz, tpx, tpy, tpz);
            const float wx = cx + tpx, wy = cy + tpy, wz = cz + tpz;
            float u = wx * invUv, v = wy * invUv;
            if (faces[f].axis == 1) { u = wx * invUv; v = wz * invUv; }
            else if (faces[f].axis == 0) { u = wz * invUv; v = wy * invUv; }

            float shade = 1.0f;
            if (applyAO && aoFadeH > 1e-4f) {
                const float t = clampf((wy - aoMinY) / aoFadeH, 0.0f, 1.0f);
                shade = lerpf(1.0f - aoDarkening, 1.0f, t);
            }
            pushVertex(wx, wy, wz, tnx, tny, tnz, u, v, cr * shade, cg * shade, cb * shade);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void TectonicComponentKernel::appendCylinder(
    float rTop, float rBot, float h, int32_t segs,
    float cx, float cy, float cz,
    uint32_t hexColor
) noexcept {
    if (segs < 6) segs = 6;
    const float cr = static_cast<float>((hexColor >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hexColor >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hexColor & 0xFF) / 255.0f;
    const float halfH = h * 0.5f;
    const float slopeY = (rBot - rTop) / maxf(1e-4f, h);
    const uint32_t sideBase = static_cast<uint32_t>(outVertCount);

    for (int32_t i = 0; i <= segs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(segs);
        const float theta = u * TWO_PI;
        const float st = sinf_det(theta), ct = cosf_det(theta);
        const float nLen = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        pushVertex(cx + rTop * st, cy + halfH, cz + rTop * ct, st / nLen, slopeY / nLen, ct / nLen, u, 1.0f, cr, cg, cb);
        pushVertex(cx + rBot * st, cy - halfH, cz + rBot * ct, st / nLen, slopeY / nLen, ct / nLen, u, 0.0f, cr, cg, cb);
    }
    for (int32_t i = 0; i < segs; ++i) {
        const uint32_t t0 = sideBase + static_cast<uint32_t>(i * 2);
        pushTri(t0, t0 + 1, t0 + 2);
        pushTri(t0 + 1, t0 + 3, t0 + 2);
    }
}

int32_t TectonicComponentKernel::buildBreezeBlockRoster(
    float width, float height, float depth,
    int32_t cols, int32_t rows, int32_t patternType
) noexcept {
    reset();
    const float w = maxf(0.5f, width);
    const float h = maxf(0.5f, height);
    const float d = maxf(0.10f, depth);
    const int32_t nC = maxi(1, mini(20, cols));
    const int32_t nR = maxi(1, mini(16, rows));
    const float cellW = w / static_cast<float>(nC);
    const float cellH = h / static_cast<float>(nR);
    const float strutT = 0.06f;

    rangeStart[0] = outIndexCount;
    for (int32_t r = 0; r <= nR; ++r) {
        appendBox(w, strutT, d, 0.0f, static_cast<float>(r) * cellH, 0.0f, 0, 0, 0, 2.0f, 1, 0.0f, 0.35f, 0.16f, 0xe2e8f0);
    }
    for (int32_t c = 0; c <= nC; ++c) {
        const float x = -w * 0.5f + static_cast<float>(c) * cellW;
        appendBox(strutT, h, d, x, h * 0.5f, 0.0f, 0, 0, 0, 2.0f, 1, 0.0f, 0.35f, 0.16f, 0xe2e8f0);
    }
    // Internal Nusantara diamond / diagonal cell struts (clipped nicely to arena cap)
    const float diagLen = hypot2f(cellW * 0.48f, cellH * 0.48f);
    for (int32_t r = 0; r < nR; ++r) {
        const float cy = (static_cast<float>(r) + 0.5f) * cellH;
        for (int32_t c = 0; c < nC; ++c) {
            if (outVertCount + 128 > MAX_TECT_VERTS) break;
            const float cx = -w * 0.5f + (static_cast<float>(c) + 0.5f) * cellW;
            if (patternType == 0) {
                appendBox(strutT * 0.7f, diagLen, d * 0.85f, cx, cy, 0.0f, 0, 0,  HALF_PI * 0.5f, 2.0f, 0, 0, 0, 0, 0xcbd5e1);
                appendBox(strutT * 0.7f, diagLen, d * 0.85f, cx, cy, 0.0f, 0, 0, -HALF_PI * 0.5f, 2.0f, 0, 0, 0, 0, 0xcbd5e1);
            } else {
                appendBox(cellW * 0.48f, strutT * 0.7f, d * 0.85f, cx, cy, 0.0f, 0, 0, 0, 2.0f, 0, 0, 0, 0, 0xcbd5e1);
            }
        }
    }
    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

int32_t TectonicComponentKernel::buildBriseSoleilCanopy(
    float width, float projDepth, float baseY,
    int32_t bladeCount, float bladeAngleRad
) noexcept {
    reset();
    const float w = maxf(0.8f, width);
    const float proj = maxf(0.5f, projDepth);
    const int32_t blades = maxi(2, mini(40, bladeCount));

    // Range 1: Angled teak wood louver blades + perimeter sub-frame (strictly >= 0.14m forward off wall)
    rangeStart[1] = outIndexCount;
    const float zCenter = 0.14f + proj * 0.5f;
    for (int32_t i = 0; i < blades; ++i) {
        const float bx = -w * 0.5f + (static_cast<float>(i) + 0.5f) * (w / static_cast<float>(blades));
        appendBox(0.045f, 0.16f, proj * 0.88f, bx, baseY, zCenter, 0.0f, bladeAngleRad, 0.0f, 2.0f, 0, 0, 0, 0, 0x9a3412);
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Dark aluminum outer frame rails + diagonal tension tie rods
    rangeStart[2] = outIndexCount;
    appendBox(w, 0.08f, 0.08f, 0.0f, baseY, 0.14f, 0, 0, 0, 1.0f, 0, 0, 0, 0, 0x18181b);
    appendBox(w, 0.08f, 0.08f, 0.0f, baseY, 0.14f + proj, 0, 0, 0, 1.0f, 0, 0, 0, 0, 0x18181b);
    for (int s = -1; s <= 1; s += 2) {
        const float sx = static_cast<float>(s) * (w * 0.44f);
        appendBox(0.08f, 0.08f, proj, sx, baseY, zCenter, 0, 0, 0, 1.0f, 0, 0, 0, 0, 0x18181b);
        const float rodLen = hypot2f(proj * 0.78f, 0.65f);
        const float rodPitch = atan2f_det(0.65f, proj * 0.78f);
        appendBox(0.025f, 0.025f, rodLen, sx, baseY + 0.32f, 0.14f + proj * 0.42f, -rodPitch, 0, 0, 1.0f, 0, 0, 0, 0, 0x334155);
    }
    rangeCount[2] = outIndexCount - rangeStart[2];
    return outIndexCount;
}

int32_t TectonicComponentKernel::buildFoundationPlinthWithSteps(
    float width, float depth, float plinthH,
    float stepWidth, int32_t stepCount
) noexcept {
    reset();
    const float w = maxf(2.0f, width);
    const float d = maxf(2.0f, depth);
    const float ph = maxf(0.20f, plinthH);
    const int32_t steps = maxi(1, mini(8, stepCount));
    const float sw = maxf(1.0f, minf(w * 0.75f, stepWidth));

    // Range 0: Raised stone foundation plinth with Contact AO at bottom Y = [0 .. 0.35m] + steps
    rangeStart[0] = outIndexCount;
    appendBox(w, ph, d, 0.0f, ph * 0.5f, 0.0f, 0, 0, 0, 2.5f, 1, 0.0f, minf(0.35f, ph), 0.20f, 0x475569);
    const float stepRise = ph / static_cast<float>(steps);
    const float stepRun = 0.32f;
    for (int32_t s = 0; s < steps; ++s) {
        const float hCur = stepRise * static_cast<float>(s + 1);
        const float cz = d * 0.5f + static_cast<float>(steps - s - 0.5f) * stepRun;
        appendBox(sw, hCur, stepRun, 0.0f, hCur * 0.5f, cz, 0, 0, 0, 2.0f, 1, 0.0f, 0.25f, 0.18f, 0x64748b);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

int32_t TectonicComponentKernel::buildEntranceWalkway(
    float width, float length, float slabH, float paverPitch
) noexcept {
    reset();
    const float w = maxf(0.8f, width);
    const float len = maxf(1.0f, length);
    const float h = maxf(0.03f, slabH);
    const float pitch = maxf(0.4f, paverPitch);
    const int32_t count = maxi(1, mini(40, static_cast<int32_t>(floorf_fast(len / pitch))));

    // Range 0: Modular concrete stone pavers
    rangeStart[0] = outIndexCount;
    const float stepLen = len / static_cast<float>(count);
    for (int32_t i = 0; i < count; ++i) {
        const float pz = -len * 0.5f + (static_cast<float>(i) + 0.5f) * stepLen;
        appendBox(w - 0.12f, h, maxf(0.25f, stepLen - 0.06f), 0.0f, h * 0.5f, pz, 0, 0, 0, 2.0f, 0, 0, 0, 0, 0xcbd5e1);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Raised side stone curbs
    rangeStart[1] = outIndexCount;
    appendBox(0.06f, h + 0.03f, len, -w * 0.5f + 0.03f, (h + 0.03f) * 0.5f, 0.0f, 0, 0, 0, 2.0f, 0, 0, 0, 0, 0x475569);
    appendBox(0.06f, h + 0.03f, len,  w * 0.5f - 0.03f, (h + 0.03f) * 0.5f, 0.0f, 0, 0, 0, 2.0f, 0, 0, 0, 0, 0x475569);
    rangeCount[1] = outIndexCount - rangeStart[1];
    return outIndexCount;
}

int32_t TectonicComponentKernel::buildRoofTrussAndMustaka(
    float spanW, float roofH, float baseY, int32_t trussCount
) noexcept {
    reset();
    const float sw = maxf(2.0f, spanW);
    const float rh = maxf(0.8f, roofH);
    const int32_t nTruss = maxi(1, mini(12, trussCount));

    // Range 1: Exposed Nusantara timber rafters & tie beams
    rangeStart[1] = outIndexCount;
    const float halfW = sw * 0.5f;
    const float rafterLen = hypot2f(halfW, rh);
    const float rafterAngle = atan2f_det(rh, halfW);
    for (int32_t i = 0; i < nTruss; ++i) {
        const float tz = (nTruss > 1) ? (-sw * 0.42f + (static_cast<float>(i) / static_cast<float>(nTruss - 1)) * sw * 0.84f) : 0.0f;
        appendBox(sw, 0.14f, 0.12f, 0.0f, baseY + 0.07f, tz, 0, 0, 0, 2.0f, 0, 0, 0, 0, 0x78350f);
        appendBox(0.14f, rh * 0.85f, 0.12f, 0.0f, baseY + rh * 0.425f, tz, 0, 0, 0, 2.0f, 0, 0, 0, 0, 0x78350f);
        appendBox(rafterLen, 0.12f, 0.12f, -halfW * 0.5f, baseY + rh * 0.5f, tz, 0, 0,  rafterAngle, 2.0f, 0, 0, 0, 0, 0x9a3412);
        appendBox(rafterLen, 0.12f, 0.12f,  halfW * 0.5f, baseY + rh * 0.5f, tz, 0, 0, -rafterAngle, 2.0f, 0, 0, 0, 0, 0x9a3412);
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Tiered bronze / terracotta Mustaka roof finial
    rangeStart[2] = outIndexCount;
    const float topY = baseY + rh;
    appendCylinder(0.14f, 0.22f, 0.22f, 10, 0.0f, topY + 0.11f, 0.0f, 0x92400e);
    appendCylinder(0.02f, 0.11f, 0.48f, 10, 0.0f, topY + 0.46f, 0.0f, 0xb45309);
    rangeCount[2] = outIndexCount - rangeStart[2];
    return outIndexCount;
}

} // namespace arscity::buildings
