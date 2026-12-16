#include "core/buildings/CurtainWallGlazingKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void CurtainWallGlazingKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    outPaneCount = 0;
    opCount = 0;
    for (int32_t r = 0; r < CW_SUB_RANGES; ++r) {
        rangeStart[r] = 0;
        rangeCount[r] = 0;
    }
}

void CurtainWallGlazingKernel::queueBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    uint8_t range, uint32_t rgbHex
) noexcept {
    if (opCount >= MAX_CW_OPS) return;
    FacadeOp& op = ops[opCount++];
    op.w = w; op.h = h; op.d = d;
    op.cx = cx; op.cy = cy; op.cz = cz;
    op.range = range;
    op.rgbHex = rgbHex;
}

void CurtainWallGlazingKernel::emitBox(const FacadeOp& op) noexcept {
    if (outVertCount + 24 > MAX_CW_VERTS || outIndexCount + 36 > MAX_CW_INDICES) return;
    const float cr = static_cast<float>((op.rgbHex >> 16) & 0xFFu) / 255.0f;
    const float cg = static_cast<float>((op.rgbHex >> 8) & 0xFFu) / 255.0f;
    const float cb = static_cast<float>(op.rgbHex & 0xFFu) / 255.0f;

    const float hw = op.w * 0.5f, hh = op.h * 0.5f, hd = op.d * 0.5f;
    struct Face { float n[3]; float p[4][3]; float u, v; };
    const Face faces[6] = {
        {{0, 0, 1},  {{-hw,-hh, hd},{ hw,-hh, hd},{ hw, hh, hd},{-hw, hh, hd}}, op.w, op.h},
        {{0, 0,-1},  {{ hw,-hh,-hd},{-hw,-hh,-hd},{-hw, hh,-hd},{ hw, hh,-hd}}, op.w, op.h},
        {{1, 0, 0},  {{ hw,-hh, hd},{ hw,-hh,-hd},{ hw, hh,-hd},{ hw, hh, hd}}, op.d, op.h},
        {{-1,0, 0},  {{-hw,-hh,-hd},{-hw,-hh, hd},{-hw, hh, hd},{-hw, hh,-hd}}, op.d, op.h},
        {{0, 1, 0},  {{-hw, hh, hd},{ hw, hh, hd},{ hw, hh,-hd},{-hw, hh,-hd}}, op.w, op.d},
        {{0,-1, 0},  {{-hw,-hh,-hd},{ hw,-hh,-hd},{ hw,-hh, hd},{-hw,-hh, hd}}, op.w, op.d},
    };
    const float qu[4] = {0.0f, 1.0f, 1.0f, 0.0f};
    const float qv[4] = {0.0f, 0.0f, 1.0f, 1.0f};

    for (int f = 0; f < 6; ++f) {
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int c = 0; c < 4; ++c) {
            const int32_t vi = outVertCount++;
            positions[vi * 3 + 0] = op.cx + faces[f].p[c][0];
            positions[vi * 3 + 1] = op.cy + faces[f].p[c][1];
            positions[vi * 3 + 2] = op.cz + faces[f].p[c][2];
            normals[vi * 3 + 0] = faces[f].n[0];
            normals[vi * 3 + 1] = faces[f].n[1];
            normals[vi * 3 + 2] = faces[f].n[2];
            uvs[vi * 2 + 0] = qu[c] * maxf(0.15f, faces[f].u * 0.5f);
            uvs[vi * 2 + 1] = qv[c] * maxf(0.15f, faces[f].v * 0.5f);
            colors[vi * 3 + 0] = cr;
            colors[vi * 3 + 1] = cg;
            colors[vi * 3 + 2] = cb;
        }
        indices[outIndexCount++] = base + 0; indices[outIndexCount++] = base + 1; indices[outIndexCount++] = base + 2;
        indices[outIndexCount++] = base + 0; indices[outIndexCount++] = base + 2; indices[outIndexCount++] = base + 3;
    }
}

int32_t CurtainWallGlazingKernel::buildCurtainWallFacade(
    float width,
    float depth,
    int32_t floors,
    float floorH,
    float nightLitRatio,
    int32_t includeBalconies,
    uint32_t seed
) noexcept {
    reset();
    const float w = maxf(4.0f, width);
    const float d = maxf(4.0f, depth);
    const int32_t fl = maxi(1, mini(12, floors));
    const float fh = clampf(floorH, 2.6f, 4.5f);
    const float litProb = clampf(nightLitRatio, 0.0f, 1.0f);
    const float totalH = static_cast<float>(fl) * fh;

    // Warm 2700K-3000K interior lit window palette (strictly NO cyan neon!)
    const uint32_t warmPal[3] = {0xFFB86Cu, 0xFFC780u, 0xFFD694u};
    uint32_t rng = seed ? seed : 0x39A17E11u;
    auto rand01 = [&]() noexcept -> float {
        rng ^= (rng << 13); rng ^= (rng >> 17); rng ^= (rng << 5);
        return static_cast<float>(rng & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
    };

    const float hw = w * 0.5f, hd = d * 0.5f;

    // 1. Spandrel Floor Slab Bands (Range 1) around perimeter at every floor transition
    for (int32_t f = 0; f <= fl; ++f) {
        const float slabY = static_cast<float>(f) * fh;
        const float bandH = (f == 0 || f == fl) ? 0.34f : 0.28f;
        queueBox(w + 0.14f, bandH, 0.14f, 0.0f, slabY,  hd + 0.03f, 1, 0x334155u);
        queueBox(w + 0.14f, bandH, 0.14f, 0.0f, slabY, -hd - 0.03f, 1, 0x334155u);
        queueBox(0.14f, bandH, d + 0.14f,  hw + 0.03f, slabY, 0.0f, 1, 0x334155u);
        queueBox(0.14f, bandH, d + 0.14f, -hw - 0.03f, slabY, 0.0f, 1, 0x334155u);
    }

    // 2. Vertical Aluminum Mullions (Range 0) on Front/Back & Side elevations
    const int32_t colsX = maxi(2, mini(8, static_cast<int32_t>(floorf_fast(w / 2.4f)) + 1));
    const int32_t colsZ = maxi(2, mini(8, static_cast<int32_t>(floorf_fast(d / 2.4f)) + 1));
    for (int32_t ix = 0; ix <= colsX; ++ix) {
        const float mx = -hw + (static_cast<float>(ix) / static_cast<float>(colsX)) * w;
        queueBox(0.12f, totalH, 0.14f, mx, totalH * 0.5f,  hd + 0.04f, 0, 0x64748Bu);
        queueBox(0.12f, totalH, 0.14f, mx, totalH * 0.5f, -hd - 0.04f, 0, 0x64748Bu);
    }
    for (int32_t iz = 1; iz < colsZ; ++iz) {
        const float mz = -hd + (static_cast<float>(iz) / static_cast<float>(colsZ)) * d;
        queueBox(0.14f, totalH, 0.12f,  hw + 0.04f, totalH * 0.5f, mz, 0, 0x64748Bu);
        queueBox(0.14f, totalH, 0.12f, -hw - 0.04f, totalH * 0.5f, mz, 0, 0x64748Bu);
    }

    // 3. Window Glass Panes (Range 2 daytime / Range 3 warm illuminated night windows)
    const float bayW = (w - 0.24f) / static_cast<float>(colsX);
    const float bayD = (d - 0.24f) / static_cast<float>(colsZ);
    const float paneH = fh - 0.42f;
    for (int32_t f = 0; f < fl; ++f) {
        const float py = static_cast<float>(f) * fh + fh * 0.5f;
        for (int32_t ix = 0; ix < colsX; ++ix) {
            const float px = -hw + 0.12f + (static_cast<float>(ix) + 0.5f) * bayW;
            const bool litF = (f >= 1) && (rand01() < litProb);
            const uint8_t rngF = litF ? 3 : 2;
            const uint32_t colF = litF ? warmPal[(ix + f) % 3] : 0x334155u;
            queueBox(bayW * 0.88f, paneH, 0.05f, px, py,  hd + 0.01f, rngF, colF);
            const bool litB = (f >= 1) && (rand01() < litProb);
            queueBox(bayW * 0.88f, paneH, 0.05f, px, py, -hd - 0.01f, litB ? 3 : 2, litB ? warmPal[(ix + f + 1) % 3] : 0x334155u);
            outPaneCount += 2;
        }
        for (int32_t iz = 0; iz < colsZ; ++iz) {
            const float pz = -hd + 0.12f + (static_cast<float>(iz) + 0.5f) * bayD;
            const bool litR = (f >= 1) && (rand01() < litProb);
            queueBox(0.05f, paneH, bayD * 0.88f,  hw + 0.01f, py, pz, litR ? 3 : 2, litR ? warmPal[(iz + f) % 3] : 0x334155u);
            const bool litL = (f >= 1) && (rand01() < litProb);
            queueBox(0.05f, paneH, bayD * 0.88f, -hw - 0.01f, py, pz, litL ? 3 : 2, litL ? warmPal[(iz + f + 2) % 3] : 0x334155u);
            outPaneCount += 2;
        }
    }

    // 4. Optional Cantilevered Juliet Balconies + Ground Canopy (Range 0/1)
    if (includeBalconies != 0 && fl >= 2) {
        queueBox(w * 0.82f, 0.14f, 1.35f, 0.0f, fh * 0.92f, hd + 0.72f, 0, 0x475569u);
        for (int32_t f = 1; f < fl; ++f) {
            const float by = static_cast<float>(f) * fh + 0.12f;
            queueBox(w * 0.65f, 0.14f, 0.85f, 0.0f, by, hd + 0.46f, 1, 0x94A3B8u);
        }
    }

    for (int32_t r = 0; r < CW_SUB_RANGES; ++r) {
        rangeStart[r] = outIndexCount;
        for (int32_t i = 0; i < opCount; ++i) {
            if (ops[i].range == r) emitBox(ops[i]);
        }
        rangeCount[r] = outIndexCount - rangeStart[r];
    }

    return outIndexCount;
}

} // namespace arscity::buildings
