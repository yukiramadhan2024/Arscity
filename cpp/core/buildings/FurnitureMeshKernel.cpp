#include "core/buildings/FurnitureMeshKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

namespace {

inline void xformVec(
    float x, float y, float z,
    float rx, float ry, float rz,
    float& ox, float& oy, float& oz
) noexcept {
    // Apply X -> Y -> Z Euler rotations cleanly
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

void FurnitureMeshKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    currentRangeIdx = 0;
    for (int i = 0; i < FURN_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t FurnitureMeshKernel::pushVertex(
    float px, float py, float pz,
    float nx, float ny, float nz,
    float u, float v,
    uint32_t hexColor
) noexcept {
    if (outVertCount >= MAX_FURN_VERTS) return MAX_FURN_VERTS - 1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    colors[idx * 3 + 0] = static_cast<float>((hexColor >> 16) & 0xFF) / 255.0f;
    colors[idx * 3 + 1] = static_cast<float>((hexColor >> 8) & 0xFF) / 255.0f;
    colors[idx * 3 + 2] = static_cast<float>(hexColor & 0xFF) / 255.0f;
    return idx;
}

void FurnitureMeshKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_FURN_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void FurnitureMeshKernel::appendBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rx, float ry, float rz,
    uint32_t hexColor
) noexcept {
    const float hx = w * 0.5f, hy = h * 0.5f, hz = d * 0.5f;
    struct FaceDef { float n[3]; float p[4][3]; };
    const FaceDef faces[6] = {
        {{0, 0, 1},  {{-hx, -hy, hz}, {hx, -hy, hz}, {hx, hy, hz}, {-hx, hy, hz}}},
        {{0, 0, -1}, {{hx, -hy, -hz}, {-hx, -hy, -hz}, {-hx, hy, -hz}, {hx, hy, -hz}}},
        {{1, 0, 0},  {{hx, -hy, hz}, {hx, -hy, -hz}, {hx, hy, -hz}, {hx, hy, hz}}},
        {{-1, 0, 0}, {{-hx, -hy, -hz}, {-hx, -hy, hz}, {-hx, hy, hz}, {-hx, hy, -hz}}},
        {{0, 1, 0},  {{-hx, hy, hz}, {hx, hy, hz}, {hx, hy, -hz}, {-hx, hy, -hz}}},
        {{0, -1, 0}, {{-hx, -hy, -hz}, {hx, -hy, -hz}, {hx, -hy, hz}, {-hx, -hy, hz}}},
    };
    const float uvC[4][2] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
    for (int f = 0; f < 6; ++f) {
        if (outVertCount + 4 > MAX_FURN_VERTS || outIndexCount + 6 > MAX_FURN_INDICES) return;
        float tnx, tny, tnz;
        xformVec(faces[f].n[0], faces[f].n[1], faces[f].n[2], rx, ry, rz, tnx, tny, tnz);
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            float tpx, tpy, tpz;
            xformVec(faces[f].p[k][0], faces[f].p[k][1], faces[f].p[k][2], rx, ry, rz, tpx, tpy, tpz);
            pushVertex(cx + tpx, cy + tpy, cz + tpz, tnx, tny, tnz, uvC[k][0], uvC[k][1], hexColor);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void FurnitureMeshKernel::appendCylinder(
    float rTop, float rBot, float h, int32_t segs,
    float cx, float cy, float cz,
    float rx, float rz,
    uint32_t hexColor
) noexcept {
    if (segs < 6) segs = 6;
    const float halfH = h * 0.5f;
    const float slopeY = (rBot - rTop) / maxf(1e-4f, h);
    const uint32_t sideBase = static_cast<uint32_t>(outVertCount);

    for (int32_t i = 0; i <= segs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(segs);
        const float theta = u * TWO_PI;
        const float st = sinf_det(theta), ct = cosf_det(theta);
        const float nLen = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        float tnx, tny, tnz;
        xformVec(st / nLen, slopeY / nLen, ct / nLen, rx, 0.0f, rz, tnx, tny, tnz);

        float tpx, tpy, tpz;
        xformVec(rTop * st, halfH, rTop * ct, rx, 0.0f, rz, tpx, tpy, tpz);
        pushVertex(cx + tpx, cy + tpy, cz + tpz, tnx, tny, tnz, u, 1.0f, hexColor);
        xformVec(rBot * st, -halfH, rBot * ct, rx, 0.0f, rz, tpx, tpy, tpz);
        pushVertex(cx + tpx, cy + tpy, cz + tpz, tnx, tny, tnz, u, 0.0f, hexColor);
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
        float tnx, tny, tnz, cpx, cpy, cpz;
        xformVec(0.0f, nyCap, 0.0f, rx, 0.0f, rz, tnx, tny, tnz);
        xformVec(0.0f, yCap, 0.0f, rx, 0.0f, rz, cpx, cpy, cpz);
        const uint32_t cIdx = static_cast<uint32_t>(pushVertex(cx + cpx, cy + cpy, cz + cpz, tnx, tny, tnz, 0.5f, 0.5f, hexColor));
        const uint32_t rBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= segs; ++i) {
            const float u = static_cast<float>(i) / static_cast<float>(segs);
            const float theta = u * TWO_PI;
            const float st = sinf_det(theta), ct = cosf_det(theta);
            float vx, vy, vz;
            xformVec(r * st, yCap, r * ct, rx, 0.0f, rz, vx, vy, vz);
            pushVertex(cx + vx, cy + vy, cz + vz, tnx, tny, tnz, 0.5f + 0.5f * st, 0.5f + 0.5f * ct, hexColor);
        }
        for (int32_t i = 0; i < segs; ++i) {
            if (cap == 0) pushTri(cIdx, rBase + static_cast<uint32_t>(i), rBase + static_cast<uint32_t>(i + 1));
            else pushTri(cIdx, rBase + static_cast<uint32_t>(i + 1), rBase + static_cast<uint32_t>(i));
        }
    }
}

void FurnitureMeshKernel::appendSphere(
    float r, int32_t wSegs, int32_t hSegs,
    float sx, float sy, float sz,
    float cx, float cy, float cz,
    uint32_t hexColor
) noexcept {
    if (wSegs < 6) wSegs = 6;
    if (hSegs < 4) hSegs = 4;
    const uint32_t base = static_cast<uint32_t>(outVertCount);
    const int32_t stride = wSegs + 1;
    for (int32_t iy = 0; iy <= hSegs; ++iy) {
        const float v = static_cast<float>(iy) / static_cast<float>(hSegs);
        const float phi = v * PI;
        const float sp = sinf_det(phi), cp = cosf_det(phi);
        for (int32_t ix = 0; ix <= wSegs; ++ix) {
            const float u = static_cast<float>(ix) / static_cast<float>(wSegs);
            const float theta = u * TWO_PI;
            const float st = sinf_det(theta), ct = cosf_det(theta);
            const float nx = -ct * sp, ny = cp, nz = st * sp;
            pushVertex(cx + r * nx * sx, cy + r * ny * sy, cz + r * nz * sz, nx, ny, nz, u, 1.0f - v, hexColor);
        }
    }
    for (int32_t iy = 0; iy < hSegs; ++iy) {
        for (int32_t ix = 0; ix < wSegs; ++ix) {
            const uint32_t a = base + static_cast<uint32_t>(iy * stride + ix + 1);
            const uint32_t b = base + static_cast<uint32_t>(iy * stride + ix);
            const uint32_t c = base + static_cast<uint32_t>((iy + 1) * stride + ix);
            const uint32_t d = base + static_cast<uint32_t>((iy + 1) * stride + ix + 1);
            if (iy != 0) pushTri(a, b, d);
            if (iy != hSegs - 1) pushTri(b, c, d);
        }
    }
}

void FurnitureMeshKernel::appendCapsule(
    float r, float len, int32_t capSegs, int32_t radSegs,
    float cx, float cy, float cz,
    float rx, float rz,
    uint32_t hexColor
) noexcept {
    if (capSegs < 2) capSegs = 2;
    if (radSegs < 6) radSegs = 6;
    const float halfLen = len * 0.5f;
    const int32_t totalLat = capSegs * 2 + 1;
    const int32_t stride = radSegs + 1;
    const uint32_t base = static_cast<uint32_t>(outVertCount);

    for (int32_t iy = 0; iy <= totalLat; ++iy) {
        float ly, ny, rScale;
        if (iy <= capSegs) {
            const float alpha = (static_cast<float>(iy) / static_cast<float>(capSegs)) * HALF_PI;
            ny = cosf_det(alpha);
            rScale = sinf_det(alpha);
            ly = halfLen + r * ny;
        } else {
            const float alpha = HALF_PI + (static_cast<float>(iy - capSegs - 1) / static_cast<float>(capSegs)) * HALF_PI;
            ny = cosf_det(alpha);
            rScale = sinf_det(alpha);
            ly = -halfLen + r * ny;
        }
        const float rRing = r * rScale;
        const float v = 1.0f - static_cast<float>(iy) / static_cast<float>(totalLat);
        for (int32_t ix = 0; ix <= radSegs; ++ix) {
            const float u = static_cast<float>(ix) / static_cast<float>(radSegs);
            const float phi = u * TWO_PI;
            const float cp = cosf_det(phi), sp = sinf_det(phi);
            float vx, vy, vz, tnx, tny, tnz;
            xformVec(-rRing * cp, ly, rRing * sp, rx, 0.0f, rz, vx, vy, vz);
            xformVec(-rScale * cp, ny, rScale * sp, rx, 0.0f, rz, tnx, tny, tnz);
            pushVertex(cx + vx, cy + vy, cz + vz, tnx, tny, tnz, u, v, hexColor);
        }
    }
    for (int32_t iy = 0; iy < totalLat; ++iy) {
        for (int32_t ix = 0; ix < radSegs; ++ix) {
            const uint32_t a = base + static_cast<uint32_t>(iy * stride + ix + 1);
            const uint32_t b = base + static_cast<uint32_t>(iy * stride + ix);
            const uint32_t c = base + static_cast<uint32_t>((iy + 1) * stride + ix);
            const uint32_t d = base + static_cast<uint32_t>((iy + 1) * stride + ix + 1);
            pushTri(a, b, d);
            pushTri(b, c, d);
        }
    }
}

void FurnitureMeshKernel::groundCalibrateMinY() noexcept {
    if (outVertCount <= 0) return;
    float minY = 1e9f;
    for (int32_t v = 0; v < outVertCount; ++v) {
        if (positions[v * 3 + 1] < minY) minY = positions[v * 3 + 1];
    }
    if (absf(minY) > 1e-5f) {
        for (int32_t v = 0; v < outVertCount; ++v) {
            positions[v * 3 + 1] -= minY;
        }
    }
}

int32_t FurnitureMeshKernel::buildFurnitureArchetype(int32_t archetypeId, float w, float d, float h) noexcept {
    reset();
    const float sw = (w > 0.1f) ? w : 1.0f;
    const float sd = (d > 0.1f) ? d : 1.0f;
    const float sh = (h > 0.1f) ? h : 1.0f;

    // Range 0 = wood/carcass, Range 1 = fabric/cushion/leaf, Range 2 = steel/ceramic/accent
    if (archetypeId == 0) {
        // 0: Japandi King Bed
        rangeStart[0] = outIndexCount;
        const float legs[4][2] = {{-sw * 0.44f, -sd * 0.44f}, {sw * 0.44f, -sd * 0.44f}, {-sw * 0.44f, sd * 0.44f}, {sw * 0.44f, sd * 0.44f}};
        for (int i = 0; i < 4; ++i) appendCylinder(0.025f, 0.018f, 0.18f, 8, legs[i][0], 0.09f, legs[i][1], 0, 0, 0x6e5039);
        appendBox(sw * 0.94f, 0.14f, sd * 0.96f, 0.0f, 0.25f, 0.0f, 0, 0, 0, 0xe3c39d);
        appendBox(sw * 0.98f, maxf(0.75f, sh), 0.08f, 0.0f, maxf(0.75f, sh) * 0.5f + 0.12f, -sd * 0.48f, 0, 0, 0, 0x6e5039);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendBox(sw * 0.88f, 0.22f, sd * 0.90f, 0.0f, 0.43f, 0.02f, 0, 0, 0, 0xe7dfd2);
        appendBox(sw * 0.89f, 0.07f, sd * 0.42f, 0.0f, 0.56f, sd * 0.24f, 0, 0, 0, 0xc9bfb0);
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[2] = outIndexCount;
        appendCapsule(0.06f, sw * 0.26f, 3, 6, -sw * 0.23f, 0.59f, -sd * 0.30f, 0.0f, HALF_PI, 0xeae4d8);
        appendCapsule(0.06f, sw * 0.26f, 3, 6,  sw * 0.23f, 0.59f, -sd * 0.30f, 0.0f, HALF_PI, 0xeae4d8);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (archetypeId == 1) {
        // 1: Modern 3-Seat Sofa
        rangeStart[0] = outIndexCount;
        const float legs[4][2] = {{-sw * 0.44f, -sd * 0.40f}, {sw * 0.44f, -sd * 0.40f}, {-sw * 0.44f, sd * 0.36f}, {sw * 0.44f, sd * 0.36f}};
        for (int i = 0; i < 4; ++i) appendCylinder(0.025f, 0.018f, 0.14f, 8, legs[i][0], 0.07f, legs[i][1], 0, 0, 0x6e5039);
        appendBox(sw * 0.94f, 0.08f, sd * 0.86f, 0.0f, 0.18f, 0.0f, 0, 0, 0, 0x6e5039);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        const float cw = (sw * 0.80f) / 3.0f;
        for (int c = -1; c <= 1; ++c) {
            appendCapsule(0.12f, sd * 0.44f, 2, 6, static_cast<float>(c) * cw, 0.34f, 0.04f, HALF_PI, 0.0f, 0xe7dfd2);
        }
        appendCapsule(0.11f, sw * 0.78f, 2, 8, 0.0f, maxf(0.64f, sh * 0.78f), -sd * 0.32f, 0.16f, HALF_PI, 0xe7dfd2);
        appendCapsule(0.085f, sd * 0.64f, 2, 6, -sw * 0.44f, 0.44f, 0.0f, HALF_PI, 0.0f, 0xc8c2b6);
        appendCapsule(0.085f, sd * 0.64f, 2, 6,  sw * 0.44f, 0.44f, 0.0f, HALF_PI, 0.0f, 0xc8c2b6);
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[2] = outIndexCount;
        appendCapsule(0.065f, 0.24f, 2, 6, -sw * 0.24f, 0.54f, -sd * 0.14f, 0.0f, HALF_PI, 0xc6a46a);
        appendCapsule(0.065f, 0.24f, 2, 6,  sw * 0.24f, 0.54f, -sd * 0.14f, 0.0f, HALF_PI, 0xc8c2b6);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (archetypeId == 2) {
        // 2: Dining / Study Table
        rangeStart[0] = outIndexCount;
        const float legH = maxf(0.45f, sh - 0.05f);
        appendBox(sw, 0.05f, sd, 0.0f, legH + 0.025f, 0.0f, 0, 0, 0, 0xe3c39d);
        appendBox(sw * 0.88f, 0.06f, sd * 0.84f, 0.0f, legH - 0.03f, 0.0f, 0, 0, 0, 0x6e5039);
        const float lx[4] = {-sw * 0.44f, sw * 0.44f, -sw * 0.44f, sw * 0.44f};
        const float lz[4] = {-sd * 0.40f, -sd * 0.40f, sd * 0.40f, sd * 0.40f};
        for (int i = 0; i < 4; ++i) {
            appendCylinder(0.028f, 0.018f, legH, 8, lx[i], legH * 0.5f, lz[i], 0.0f, 0.0f, 0xe3c39d);
        }
        rangeCount[0] = outIndexCount - rangeStart[0];
    } else if (archetypeId == 3) {
        // 3: Ergonomic Lounge / Dining Chair
        rangeStart[0] = outIndexCount;
        const float seatY = 0.44f;
        const float lx[4] = {-sw * 0.38f, sw * 0.38f, -sw * 0.38f, sw * 0.38f};
        const float lz[4] = {-sd * 0.38f, -sd * 0.38f, sd * 0.38f, sd * 0.38f};
        for (int i = 0; i < 4; ++i) appendCylinder(0.020f, 0.014f, seatY, 8, lx[i], seatY * 0.5f, lz[i], 0, 0, 0x6e5039);
        appendBox(sw * 0.86f, 0.03f, 0.03f, 0.0f, 0.16f, -sd * 0.36f, 0, 0, 0, 0x6e5039);
        appendBox(sw * 0.86f, 0.03f, 0.03f, 0.0f, 0.16f,  sd * 0.36f, 0, 0, 0, 0x6e5039);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendBox(sw * 0.90f, 0.055f, sd * 0.88f, 0.0f, seatY + 0.025f, 0.0f, 0, 0, 0, 0xe7dfd2);
        const float backH = maxf(0.35f, sh - seatY);
        appendBox(sw * 0.86f, backH, 0.045f, 0.0f, seatY + backH * 0.5f + 0.02f, -sd * 0.42f, -0.08f, 0, 0, 0x6e5039);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (archetypeId == 4) {
        // 4: Shelving / Bookshelf Cabinet
        rangeStart[0] = outIndexCount;
        appendBox(0.04f, sh, sd, -sw * 0.5f + 0.02f, sh * 0.5f, 0.0f, 0, 0, 0, 0xe3c39d);
        appendBox(0.04f, sh, sd,  sw * 0.5f - 0.02f, sh * 0.5f, 0.0f, 0, 0, 0, 0xe3c39d);
        appendBox(sw, sh, 0.03f, 0.0f, sh * 0.5f, -sd * 0.5f + 0.015f, 0, 0, 0, 0x6e5039);
        const int shelves = 4;
        for (int s = 0; s <= shelves; ++s) {
            const float sy = 0.06f + (static_cast<float>(s) / static_cast<float>(shelves)) * (sh - 0.09f);
            appendBox(sw - 0.04f, 0.035f, sd, 0.0f, sy, 0.0f, 0, 0, 0, 0xe3c39d);
        }
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        const uint32_t bookPalette[3] = {0x23395b, 0xb56b5e, 0x5e7560};
        for (int s = 0; s < 3; ++s) {
            const float sy = 0.08f + (static_cast<float>(s) / 4.0f) * (sh - 0.09f) + 0.14f;
            appendBox(0.18f, 0.24f, sd * 0.65f, -sw * 0.25f + static_cast<float>(s) * 0.12f, sy, 0.02f, 0, 0, 0, bookPalette[s]);
        }
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (archetypeId == 5) {
        // 5: Wardrobe Closet
        rangeStart[0] = outIndexCount;
        appendBox(sw, sh - 0.08f, sd, 0.0f, (sh - 0.08f) * 0.5f + 0.08f, 0.0f, 0, 0, 0, 0xe3c39d);
        appendBox(sw * 0.96f, 0.08f, sd * 0.92f, 0.0f, 0.04f, 0.0f, 0, 0, 0, 0x6e5039);
        appendBox(sw + 0.03f, 0.05f, sd + 0.03f, 0.0f, sh - 0.025f, 0.0f, 0, 0, 0, 0x6e5039);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[2] = outIndexCount;
        appendBox(0.02f, 0.42f, 0.025f, -0.04f, sh * 0.52f, sd * 0.5f + 0.012f, 0, 0, 0, 0xc6a46a);
        appendBox(0.02f, 0.42f, 0.025f,  0.04f, sh * 0.52f, sd * 0.5f + 0.012f, 0, 0, 0, 0xc6a46a);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (archetypeId == 6) {
        // 6: Kitchen Island & Counter
        rangeStart[0] = outIndexCount;
        const float baseH = maxf(0.70f, sh - 0.05f);
        appendBox(sw * 0.96f, baseH, sd * 0.92f, 0.0f, baseH * 0.5f, 0.0f, 0, 0, 0, 0xe3c39d);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[2] = outIndexCount;
        appendBox(sw, 0.05f, sd, 0.0f, baseH + 0.025f, 0.0f, 0, 0, 0, 0xeae4d8);
        appendBox(0.48f, 0.04f, 0.36f, -sw * 0.22f, baseH + 0.052f, 0.0f, 0, 0, 0, 0xc8cdd3);
        appendCylinder(0.018f, 0.018f, 0.24f, 8, -sw * 0.22f, baseH + 0.17f, -0.18f, 0, 0, 0xc8cdd3);
        appendBox(0.54f, 0.03f, 0.42f, sw * 0.22f, baseH + 0.06f, 0.0f, 0, 0, 0, 0x1f2937);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (archetypeId == 7) {
        // 7: Office Workstation Desk + Dual Monitor
        rangeStart[0] = outIndexCount;
        const float deskY = 0.74f;
        appendBox(sw, 0.045f, sd, 0.0f, deskY, 0.0f, 0, 0, 0, 0xe3c39d);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[2] = outIndexCount;
        appendBox(0.05f, deskY - 0.02f, sd * 0.85f, -sw * 0.44f, (deskY - 0.02f) * 0.5f, 0.0f, 0, 0, 0, 0x1f2937);
        appendBox(0.05f, deskY - 0.02f, sd * 0.85f,  sw * 0.44f, (deskY - 0.02f) * 0.5f, 0.0f, 0, 0, 0, 0x1f2937);
        appendBox(0.06f, 0.14f, 0.05f, 0.0f, deskY + 0.09f, -sd * 0.25f, 0, 0, 0, 0x1f2937);
        appendBox(minf(0.68f, sw * 0.55f), 0.34f, 0.03f, 0.0f, deskY + 0.26f, -sd * 0.24f, 0, 0, 0, 0x1e293b);
        appendBox(0.42f, 0.02f, 0.14f, 0.0f, deskY + 0.03f, 0.10f, 0, 0, 0, 0x334155);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (archetypeId == 8) {
        // 8: Tropical Ceiling Fan (anchored cleanly above floor clearance if placed stand-alone, or 0..h)
        rangeStart[2] = outIndexCount;
        appendCylinder(0.06f, 0.08f, 0.04f, 10, 0.0f, sh - 0.02f, 0.0f, 0, 0, 0x1f2937);
        appendCylinder(0.018f, 0.018f, maxf(0.20f, sh - 0.12f), 8, 0.0f, sh * 0.5f, 0.0f, 0, 0, 0x1f2937);
        appendCylinder(0.13f, 0.12f, 0.09f, 12, 0.0f, 0.08f, 0.0f, 0, 0, 0x1f2937);
        rangeCount[2] = outIndexCount - rangeStart[2];

        rangeStart[0] = outIndexCount;
        const float bLen = maxf(0.35f, sw * 0.42f);
        for (int b = 0; b < 4; ++b) {
            const float ang = static_cast<float>(b) * HALF_PI;
            const float bx = cosf_det(ang) * (bLen * 0.52f);
            const float bz = sinf_det(ang) * (bLen * 0.52f);
            appendBox(bLen, 0.018f, 0.11f, bx, 0.08f, bz, 0.12f, -ang, 0.0f, 0xa57e57);
        }
        rangeCount[0] = outIndexCount - rangeStart[0];
    } else if (archetypeId == 9) {
        // 9: Indoor Potted Ficus / Monstera
        rangeStart[2] = outIndexCount;
        const float potH = maxf(0.28f, sh * 0.34f);
        appendCylinder(sw * 0.42f, sw * 0.30f, potH, 12, 0.0f, potH * 0.5f, 0.0f, 0, 0, 0xeae4d8);
        rangeCount[2] = outIndexCount - rangeStart[2];

        rangeStart[0] = outIndexCount;
        appendCylinder(0.03f, 0.045f, sh * 0.45f, 8, 0.0f, potH + sh * 0.22f, 0.0f, 0, 0, 0x6e5039);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        const float topY = potH + sh * 0.45f;
        appendSphere(sw * 0.34f, 8, 6, 1.0f, 0.85f, 1.0f, 0.0f, topY + 0.05f, 0.0f, 0x4d6e48);
        appendSphere(sw * 0.26f, 8, 5, 1.0f, 0.78f, 1.0f,  sw * 0.22f, topY - 0.04f,  0.10f, 0x4d6e48);
        appendSphere(sw * 0.26f, 8, 5, 1.0f, 0.78f, 1.0f, -sw * 0.22f, topY - 0.03f, -0.08f, 0x4d6e48);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (archetypeId == 10) {
        // 10: Architectural Floor / Table Lamp
        rangeStart[2] = outIndexCount;
        appendCylinder(sw * 0.34f, sw * 0.38f, 0.04f, 12, 0.0f, 0.02f, 0.0f, 0, 0, 0x1f2937);
        appendCylinder(0.016f, 0.018f, maxf(0.25f, sh - 0.28f), 8, 0.0f, (sh - 0.24f) * 0.5f + 0.02f, 0.0f, 0, 0, 0xc6a46a);
        rangeCount[2] = outIndexCount - rangeStart[2];

        rangeStart[1] = outIndexCount;
        const float shadeH = minf(0.32f, sh * 0.32f);
        appendCylinder(sw * 0.28f, sw * 0.44f, shadeH, 14, 0.0f, sh - shadeH * 0.5f, 0.0f, 0, 0, 0xf4f1ea);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else {
        // 11: Cafe / Retail Display Counter
        rangeStart[0] = outIndexCount;
        appendBox(sw, sh * 0.72f, sd, 0.0f, sh * 0.36f, 0.0f, 0, 0, 0, 0xa57e57);
        const int slats = 9;
        for (int s = 0; s < slats; ++s) {
            const float px = -sw * 0.44f + (static_cast<float>(s) / static_cast<float>(slats - 1)) * (sw * 0.88f);
            appendBox(0.04f, sh * 0.66f, 0.04f, px, sh * 0.36f, sd * 0.5f + 0.015f, 0, 0, 0, 0xe3c39d);
        }
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[2] = outIndexCount;
        appendBox(sw + 0.06f, 0.05f, sd + 0.08f, 0.0f, sh * 0.72f + 0.025f, 0.0f, 0, 0, 0, 0xeae4d8);
        appendBox(sw * 0.42f, sh * 0.26f, sd * 0.65f, -sw * 0.22f, sh * 0.87f, 0.0f, 0, 0, 0, 0xcbd5e1);
        appendBox(0.32f, 0.22f, 0.04f, sw * 0.25f, sh * 0.86f, 0.0f, 0, 0, 0, 0x1f2937);
        rangeCount[2] = outIndexCount - rangeStart[2];
    }

    groundCalibrateMinY();
    return outIndexCount;
}

} // namespace arscity::buildings
