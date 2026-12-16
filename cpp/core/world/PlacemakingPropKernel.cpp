#include "core/world/PlacemakingPropKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

namespace {

inline void eulerPlace(float x, float y, float z, float rx, float ry, float rz, float& ox, float& oy, float& oz) noexcept {
    const float cx = cosf_det(rx), sx = sinf_det(rx);
    const float y1 = y * cx - z * sx, z1 = y * sx + z * cx, x1 = x;
    const float cy = cosf_det(ry), sy = sinf_det(ry);
    const float x2 = x1 * cy + z1 * sy, z2 = -x1 * sy + z1 * cy, y2 = y1;
    const float cz = cosf_det(rz), sz = sinf_det(rz);
    ox = x2 * cz - y2 * sz;
    oy = x2 * sz + y2 * cz;
    oz = z2;
}

} // namespace

void PlacemakingPropKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int i = 0; i < PLACE_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t PlacemakingPropKernel::pushVertex(
    float px, float py, float pz, float nx, float ny, float nz,
    float u, float v, float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_PLACE_VERTS) return MAX_PLACE_VERTS - 1;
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

void PlacemakingPropKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_PLACE_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void PlacemakingPropKernel::appendBox(
    float w, float h, float d, float cx, float cy, float cz,
    float rx, float ry, float rz, float uvScale, uint32_t hex, int32_t applyAO
) noexcept {
    const float cr = static_cast<float>((hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hex & 0xFF) / 255.0f;
    const float hx = w * 0.5f, hy = h * 0.5f, hz = d * 0.5f;
    const float invUv = (uvScale > 1e-4f) ? (1.0f / uvScale) : 0.5f;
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
        if (outVertCount + 4 > MAX_PLACE_VERTS || outIndexCount + 6 > MAX_PLACE_INDICES) return;
        float tnx, tny, tnz;
        eulerPlace(faces[f].n[0], faces[f].n[1], faces[f].n[2], rx, ry, rz, tnx, tny, tnz);
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            float tpx, tpy, tpz;
            eulerPlace(faces[f].p[k][0], faces[f].p[k][1], faces[f].p[k][2], rx, ry, rz, tpx, tpy, tpz);
            const float wx = cx + tpx, wy = cy + tpy, wz = cz + tpz;
            float u = wx * invUv, v = wy * invUv;
            if (faces[f].axis == 1) { u = wx * invUv; v = wz * invUv; }
            else if (faces[f].axis == 0) { u = wz * invUv; v = wy * invUv; }
            const float sh = applyAO ? lerpf(0.82f, 1.0f, clampf(wy / 0.35f, 0.0f, 1.0f)) : 1.0f;
            pushVertex(wx, wy, wz, tnx, tny, tnz, u, v, cr * sh, cg * sh, cb * sh);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void PlacemakingPropKernel::appendCylinder(float rt, float rb, float h, int32_t segs, float cx, float cy, float cz, uint32_t hex) noexcept {
    if (segs < 6) segs = 6;
    const float cr = static_cast<float>((hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hex & 0xFF) / 255.0f;
    const float halfH = h * 0.5f;
    const float slopeY = (rb - rt) / maxf(1e-4f, h);
    const uint32_t sBase = static_cast<uint32_t>(outVertCount);
    for (int32_t i = 0; i <= segs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(segs);
        const float theta = u * TWO_PI;
        const float st = sinf_det(theta), ct = cosf_det(theta);
        const float nl = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        pushVertex(cx + rt * st, cy + halfH, cz + rt * ct, st / nl, slopeY / nl, ct / nl, u, 1.0f, cr, cg, cb);
        pushVertex(cx + rb * st, cy - halfH, cz + rb * ct, st / nl, slopeY / nl, ct / nl, u, 0.0f, cr * 0.88f, cg * 0.88f, cb * 0.88f);
    }
    for (int32_t i = 0; i < segs; ++i) {
        const uint32_t t0 = sBase + static_cast<uint32_t>(i * 2);
        pushTri(t0, t0 + 1, t0 + 2);
        pushTri(t0 + 1, t0 + 3, t0 + 2);
    }
    for (int cap = 0; cap < 2; ++cap) {
        const float r = (cap == 0) ? rt : rb;
        if (r <= 1e-4f) continue;
        const float yCap = (cap == 0) ? halfH : -halfH;
        const float nyCap = (cap == 0) ? 1.0f : -1.0f;
        const uint32_t cIdx = static_cast<uint32_t>(pushVertex(cx, cy + yCap, cz, 0, nyCap, 0, 0.5f, 0.5f, cr, cg, cb));
        const uint32_t rBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= segs; ++i) {
            const float theta = (static_cast<float>(i) / static_cast<float>(segs)) * TWO_PI;
            const float st = sinf_det(theta), ct = cosf_det(theta);
            pushVertex(cx + r * st, cy + yCap, cz + r * ct, 0, nyCap, 0, 0.5f + 0.5f * st, 0.5f + 0.5f * ct, cr, cg, cb);
        }
        for (int32_t i = 0; i < segs; ++i) {
            if (cap == 0) pushTri(cIdx, rBase + static_cast<uint32_t>(i), rBase + static_cast<uint32_t>(i + 1));
            else pushTri(cIdx, rBase + static_cast<uint32_t>(i + 1), rBase + static_cast<uint32_t>(i));
        }
    }
}

void PlacemakingPropKernel::appendSphere(
    float r, int32_t wSegs, int32_t hSegs,
    float sx, float sy, float sz,
    float cx, float cy, float cz, uint32_t hex
) noexcept {
    if (wSegs < 6) wSegs = 6;
    if (hSegs < 4) hSegs = 4;
    const float cr = static_cast<float>((hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hex & 0xFF) / 255.0f;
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
            pushVertex(cx + r * nx * sx, cy + r * ny * sy, cz + r * nz * sz, nx, ny, nz, u, 1.0f - v, cr, cg, cb);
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

void PlacemakingPropKernel::groundAlignMinY() noexcept {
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

int32_t PlacemakingPropKernel::buildPlacemakingLandmark(int32_t propCode, float scale) noexcept {
    reset();
    const float s = (scale > 0.1f) ? scale : 1.0f;

    if (propCode == PLACE_PENDOPO_GAZEBO) {
        rangeStart[0] = outIndexCount;
        appendBox(4.2f * s, 0.30f * s, 4.2f * s, 0, 0.15f * s, 0, 0, 0, 0, 2.0f, 0x64748b, 1);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        const float px[4] = {-1.7f * s, 1.7f * s, -1.7f * s, 1.7f * s};
        const float pz[4] = {-1.7f * s, -1.7f * s, 1.7f * s, 1.7f * s};
        for (int i = 0; i < 4; ++i) appendCylinder(0.11f * s, 0.13f * s, 2.6f * s, 8, px[i], 1.60f * s, pz[i], 0x78350f);
        appendCylinder(0.25f * s, 3.2f * s, 1.35f * s, 4, 0, 3.55f * s, 0, 0x9a3412);
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (propCode == PLACE_FOUNTAIN_PLAZA) {
        rangeStart[0] = outIndexCount;
        appendCylinder(3.2f * s, 3.4f * s, 0.45f * s, 10, 0, 0.225f * s, 0, 0x64748b);
        appendCylinder(0.55f * s, 0.70f * s, 1.25f * s, 10, 0, 0.85f * s, 0, 0x94a3b8);
        appendCylinder(1.25f * s, 0.65f * s, 0.28f * s, 10, 0, 1.55f * s, 0, 0x94a3b8);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[2] = outIndexCount;
        appendCylinder(2.9f * s, 2.9f * s, 0.08f * s, 12, 0, 0.40f * s, 0, 0x38bdf8);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (propCode == PLACE_TIMBER_BRIDGE) {
        rangeStart[1] = outIndexCount;
        const int32_t planks = 12;
        const float span = 6.0f * s;
        for (int32_t i = 0; i < planks; ++i) {
            const float t = (static_cast<float>(i) / static_cast<float>(planks - 1)) - 0.5f;
            const float pz = t * span;
            const float py = (1.0f - t * t * 4.0f) * 0.65f * s + 0.12f * s;
            const float pitch = -t * 0.48f;
            appendBox(2.2f * s, 0.10f * s, 0.42f * s, 0, py, pz, pitch, 0, 0, 1.5f, 0x9a3412, 0);
        }
        for (int sgn = -1; sgn <= 1; sgn += 2) {
            appendBox(0.08f * s, 0.08f * s, span, static_cast<float>(sgn) * 1.05f * s, 1.15f * s, 0, 0, 0, 0, 1.0f, 0x78350f, 0);
            for (int p = -1; p <= 1; ++p) {
                appendBox(0.10f * s, 1.10f * s, 0.10f * s, static_cast<float>(sgn) * 1.05f * s, 0.60f * s, static_cast<float>(p) * 2.2f * s, 0, 0, 0, 1.0f, 0x78350f, 0);
            }
        }
        rangeCount[1] = outIndexCount - rangeStart[1];
    } else if (propCode == PLACE_BOUGAIN_PERGOLA) {
        rangeStart[1] = outIndexCount;
        const float px[4] = {-2.2f * s, 2.2f * s, -2.2f * s, 2.2f * s};
        const float pz[4] = {-1.4f * s, -1.4f * s, 1.4f * s, 1.4f * s};
        for (int i = 0; i < 4; ++i) appendBox(0.18f * s, 2.8f * s, 0.18f * s, px[i], 1.4f * s, pz[i], 0, 0, 0, 1.5f, 0x78350f, 1);
        for (int i = 0; i < 7; ++i) {
            const float rx = -2.1f * s + static_cast<float>(i) * 0.70f * s;
            appendBox(0.08f * s, 0.16f * s, 3.2f * s, rx, 2.85f * s, 0, 0, 0, 0, 1.5f, 0x9a3412, 0);
        }
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[2] = outIndexCount;
        appendSphere(0.75f * s, 7, 5, 1.6f, 0.45f, 1.2f, -0.8f * s, 3.05f * s, 0.2f * s, 0xfc8296);
        appendSphere(0.68f * s, 7, 5, 1.4f, 0.45f, 1.1f,  0.9f * s, 3.05f * s, -0.2f * s, 0x3b852e);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (propCode == PLACE_CANDI_BENTAR_GATE) {
        // Nusantara Split Temple Gate (Candi Bentar)
        rangeStart[0] = outIndexCount;
        for (int side = -1; side <= 1; side += 2) {
            const float bx = static_cast<float>(side) * 2.1f * s;
            for (int tier = 0; tier < 5; ++tier) {
                const float tw = (1.6f - static_cast<float>(tier) * 0.22f) * s;
                const float ty = (0.45f + static_cast<float>(tier) * 0.90f) * s;
                appendBox(tw, 0.90f * s, 1.4f * s, bx, ty, 0, 0, 0, 0, 1.5f, 0x9a3412, tier == 0 ? 1 : 0);
            }
        }
        rangeCount[0] = outIndexCount - rangeStart[0];
    } else if (propCode == PLACE_TUGU_MONUMENT) {
        rangeStart[0] = outIndexCount;
        appendBox(3.4f * s, 0.55f * s, 3.4f * s, 0, 0.275f * s, 0, 0, 0, 0, 2.0f, 0xe2e8f0, 1);
        appendCylinder(0.55f * s, 0.95f * s, 5.2f * s, 8, 0, 3.15f * s, 0, 0xf8fafc);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[2] = outIndexCount;
        appendCylinder(0.05f * s, 0.35f * s, 1.2f * s, 8, 0, 6.35f * s, 0, 0xf59e0b);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (propCode == PLACE_AMPHITHEATER) {
        rangeStart[0] = outIndexCount;
        for (int step = 0; step < 5; ++step) {
            const float w = (8.0f - static_cast<float>(step) * 0.9f) * s;
            const float y = (0.20f + static_cast<float>(step) * 0.40f) * s;
            const float z = (-static_cast<float>(step) * 0.65f) * s;
            appendBox(w, 0.40f * s, 0.70f * s, 0, y, z, 0, 0, 0, 2.0f, 0x94a3b8, step == 0 ? 1 : 0);
        }
        rangeCount[0] = outIndexCount - rangeStart[0];
    } else if (propCode == PLACE_BAMBOO_GROVE) {
        rangeStart[1] = outIndexCount;
        for (int b = 0; b < 7; ++b) {
            const float ang = static_cast<float>(b) * (TWO_PI / 7.0f);
            const float bx = cosf_det(ang) * 0.55f * s, bz = sinf_det(ang) * 0.55f * s;
            const float bh = (3.8f + static_cast<float>(b % 3) * 0.8f) * s;
            appendCylinder(0.055f * s, 0.075f * s, bh, 6, bx, bh * 0.5f, bz, 0xca8a04);
        }
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[2] = outIndexCount;
        appendSphere(0.95f * s, 8, 5, 1.15f, 0.75f, 1.15f, 0, 4.4f * s, 0, 0x4d7c0f);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else if (propCode == PLACE_BANYAN_HERITAGE) {
        rangeStart[0] = outIndexCount;
        appendBox(4.8f * s, 0.25f * s, 4.8f * s, 0, 0.125f * s, 0, 0, 0, 0, 2.0f, 0xf8fafc, 1);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendCylinder(0.45f * s, 0.75f * s, 3.6f * s, 10, 0, 2.05f * s, 0, 0x452e1e);
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[2] = outIndexCount;
        appendSphere(2.4f * s, 9, 6, 1.35f, 0.65f, 1.35f, 0, 4.6f * s, 0, 0x2f6b22);
        rangeCount[2] = outIndexCount - rangeStart[2];
    } else {
        // PLACE_PLAZA_LANTERN
        rangeStart[0] = outIndexCount;
        appendBox(2.2f * s, 0.45f * s, 0.65f * s, 0, 0.225f * s, 0, 0, 0, 0, 1.5f, 0x475569, 1);
        rangeCount[0] = outIndexCount - rangeStart[0];

        rangeStart[1] = outIndexCount;
        appendCylinder(0.06f * s, 0.08f * s, 2.8f * s, 8, -1.4f * s, 1.4f * s, 0, 0x1e293b);
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[2] = outIndexCount;
        appendBox(0.28f * s, 0.36f * s, 0.28f * s, -1.4f * s, 2.90f * s, 0, 0, 0, 0, 1.0f, 0xfde68a, 0);
        rangeCount[2] = outIndexCount - rangeStart[2];
    }

    groundAlignMinY();
    return outIndexCount;
}

} // namespace arscity::world
