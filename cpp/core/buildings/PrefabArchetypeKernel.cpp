#include "core/buildings/PrefabArchetypeKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

namespace {

inline void eulerXYZP(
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

void PrefabArchetypeKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    boxCnt = 0;
    frustCnt = 0;
    cylCnt = 0;
    for (int i = 0; i < PREFAB_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

void PrefabArchetypeKernel::qBox(
    float w, float h, float d, float cx, float cy, float cz,
    float rx, float ry, float rz, float uvScale, int32_t rangeIdx,
    int32_t applyAO, float aoMinY, float aoFadeH, float aoDark, uint32_t hex
) noexcept {
    if (boxCnt >= MAX_OPS_PER_ARCH) return;
    qBoxes[boxCnt++] = {w, h, d, cx, cy, cz, rx, ry, rz, uvScale, rangeIdx, applyAO, aoMinY, aoFadeH, aoDark, hex};
}

void PrefabArchetypeKernel::qFrustum(float bw, float bl, float tw, float tl, float y0, float h, int32_t rangeIdx, uint32_t hex) noexcept {
    if (frustCnt >= 32) return;
    qFrusts[frustCnt++] = {bw, bl, tw, tl, y0, h, 2.0f, rangeIdx, hex};
}

void PrefabArchetypeKernel::qCyl(float rt, float rb, float h, int32_t segs, float cx, float cy, float cz, int32_t rangeIdx, uint32_t hex) noexcept {
    if (cylCnt >= 64) return;
    qCyls[cylCnt++] = {rt, rb, h, cx, cy, cz, segs, rangeIdx, hex};
}

int32_t PrefabArchetypeKernel::pushVertex(
    float px, float py, float pz, float nx, float ny, float nz,
    float u, float v, float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_PREFAB_VERTS) return MAX_PREFAB_VERTS - 1;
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

void PrefabArchetypeKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_PREFAB_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void PrefabArchetypeKernel::emitBox(const BoxOp& op) noexcept {
    const float cr = static_cast<float>((op.hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((op.hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(op.hex & 0xFF) / 255.0f;
    const float hx = op.w * 0.5f, hy = op.h * 0.5f, hz = op.d * 0.5f;
    const float invUv = (op.uvScale > 1e-4f) ? (1.0f / op.uvScale) : 0.333333f;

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
        if (outVertCount + 4 > MAX_PREFAB_VERTS || outIndexCount + 6 > MAX_PREFAB_INDICES) return;
        float tnx, tny, tnz;
        eulerXYZP(faces[f].n[0], faces[f].n[1], faces[f].n[2], op.rx, op.ry, op.rz, tnx, tny, tnz);
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            float tpx, tpy, tpz;
            eulerXYZP(faces[f].p[k][0], faces[f].p[k][1], faces[f].p[k][2], op.rx, op.ry, op.rz, tpx, tpy, tpz);
            const float wx = op.cx + tpx, wy = op.cy + tpy, wz = op.cz + tpz;
            float u = wx * invUv, v = wy * invUv;
            if (faces[f].axis == 1) { u = wx * invUv; v = wz * invUv; }
            else if (faces[f].axis == 0) { u = wz * invUv; v = wy * invUv; }

            float shade = 1.0f;
            if (op.applyAO && op.aoFadeH > 1e-4f) {
                const float t = clampf((wy - op.aoMinY) / op.aoFadeH, 0.0f, 1.0f);
                shade = lerpf(1.0f - op.aoDark, 1.0f, t);
            }
            pushVertex(wx, wy, wz, tnx, tny, tnz, u, v, cr * shade, cg * shade, cb * shade);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void PrefabArchetypeKernel::emitFrustum(const FrustumOp& op) noexcept {
    const float cr = static_cast<float>((op.hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((op.hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(op.hex & 0xFF) / 255.0f;

    const float bx = op.bw * 0.5f, bz = op.bl * 0.5f;
    const float tx = op.tw * 0.5f, tz = op.tl * 0.5f;
    const float y0 = op.y0, y1 = op.y0 + op.h;
    const float invUv = 0.5f;

    auto emitQuad = [&](float p0x, float p0y, float p0z,
                        float p1x, float p1y, float p1z,
                        float p2x, float p2y, float p2z,
                        float p3x, float p3y, float p3z,
                        float aoDarkBottom) noexcept {
        if (outVertCount + 4 > MAX_PREFAB_VERTS || outIndexCount + 6 > MAX_PREFAB_INDICES) return;
        const float ux = p1x - p0x, uy = p1y - p0y, uz = p1z - p0z;
        const float vx = p2x - p0x, vy = p2y - p0y, vz = p2z - p0z;
        float nx = uy * vz - uz * vy;
        float ny = uz * vx - ux * vz;
        float nz = ux * vy - uy * vx;
        const float nl = sqrtf_fast(nx * nx + ny * ny + nz * nz);
        if (nl > 1e-5f) { nx /= nl; ny /= nl; nz /= nl; } else { ny = 1.0f; }

        const float pts[4][3] = {{p0x, p0y, p0z}, {p1x, p1y, p1z}, {p2x, p2y, p2z}, {p3x, p3y, p3z}};
        const float uvc[4][2] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            const float shade = (k < 2) ? aoDarkBottom : 1.0f;
            pushVertex(pts[k][0], pts[k][1], pts[k][2], nx, ny, nz,
                       (pts[k][0] + pts[k][2]) * invUv + uvc[k][0] * 0.1f, pts[k][1] * invUv,
                       cr * shade, cg * shade, cb * shade);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    };

    emitQuad(-bx, y0,  bz,  bx, y0,  bz,  tx, y1,  tz, -tx, y1,  tz, 0.84f);
    emitQuad( bx, y0, -bz, -bx, y0, -bz, -tx, y1, -tz,  tx, y1, -tz, 0.84f);
    emitQuad( bx, y0,  bz,  bx, y0, -bz,  tx, y1, -tz,  tx, y1,  tz, 0.84f);
    emitQuad(-bx, y0, -bz, -bx, y0,  bz, -tx, y1,  tz, -tx, y1, -tz, 0.84f);
    if (op.tw > 0.05f && op.tl > 0.05f) {
        emitQuad(-tx, y1, tz, tx, y1, tz, tx, y1, -tz, -tx, y1, -tz, 1.0f);
    }
    // Solid underside soffit so FP upward view never sees transparent hollow roof
    emitQuad(-bx, y0, -bz, bx, y0, -bz, bx, y0, bz, -bx, y0, bz, 0.80f);
}

void PrefabArchetypeKernel::emitCyl(const CylOp& op) noexcept {
    const int32_t segs = maxi(6, op.segs);
    const float cr = static_cast<float>((op.hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((op.hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(op.hex & 0xFF) / 255.0f;
    const float halfH = op.h * 0.5f;
    const float slopeY = (op.rb - op.rt) / maxf(1e-4f, op.h);
    const uint32_t sBase = static_cast<uint32_t>(outVertCount);

    for (int32_t i = 0; i <= segs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(segs);
        const float theta = u * TWO_PI;
        const float st = sinf_det(theta), ct = cosf_det(theta);
        const float nLen = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        pushVertex(op.cx + op.rt * st, op.cy + halfH, op.cz + op.rt * ct, st / nLen, slopeY / nLen, ct / nLen, u, 1.0f, cr, cg, cb);
        pushVertex(op.cx + op.rb * st, op.cy - halfH, op.cz + op.rb * ct, st / nLen, slopeY / nLen, ct / nLen, u, 0.0f, cr * 0.88f, cg * 0.88f, cb * 0.88f);
    }
    for (int32_t i = 0; i < segs; ++i) {
        const uint32_t t0 = sBase + static_cast<uint32_t>(i * 2);
        pushTri(t0, t0 + 1, t0 + 2);
        pushTri(t0 + 1, t0 + 3, t0 + 2);
    }
}

void PrefabArchetypeKernel::queueFacadeWindowGrid(
    float wallW, float wallZ, float dirZSign, float baseY, int32_t floors, float floorH,
    int32_t rangeGlass, int32_t rangeTrim
) noexcept {
    const int32_t bays = maxi(1, mini(6, static_cast<int32_t>(floorf_fast(wallW / 2.6f))));
    const float stepX = wallW / static_cast<float>(bays + 1);
    const float winW = minf(1.45f, stepX * 0.62f);
    const float winH = minf(1.55f, floorH * 0.50f);
    const float zGlass = wallZ + dirZSign * 0.12f;
    const float zFrame = wallZ + dirZSign * 0.16f;

    for (int32_t f = 0; f < floors; ++f) {
        const float cy = baseY + static_cast<float>(f) * floorH + floorH * 0.54f;
        for (int32_t b = 1; b <= bays; ++b) {
            const float wx = -wallW * 0.5f + static_cast<float>(b) * stepX;
            qBox(winW, winH, 0.03f, wx, cy, zGlass, 0, 0, 0, 1.0f, rangeGlass, 0, 0, 0, 0, 0x93c5fd);
            qBox(winW + 0.10f, 0.07f, 0.08f, wx, cy - winH * 0.5f, zFrame, 0, 0, 0, 1.0f, rangeTrim, 0, 0, 0, 0, 0x334155);
            qBox(winW + 0.08f, 0.06f, 0.08f, wx, cy + winH * 0.5f, zFrame, 0, 0, 0, 1.0f, rangeTrim, 0, 0, 0, 0, 0x334155);
        }
    }
}

int32_t PrefabArchetypeKernel::buildPrefabArchetype(
    int32_t archetypeCode,
    float width,
    float depth,
    int32_t floors,
    float floorH
) noexcept {
    reset();
    const float w = maxf(4.0f, width);
    const float d = maxf(4.0f, depth);
    const int32_t fl = maxi(1, mini(14, floors));
    const float fh = maxf(2.6f, floorH);
    const float plinthH = 0.35f;
    const float bodyH = static_cast<float>(fl) * fh;
    const float roofBaseY = plinthH + bodyH;

    // 1. Universal ground stone foundation plinth (0..0.35m) with baked Contact AO!
    qBox(w + 0.30f, plinthH, d + 0.30f, 0.0f, plinthH * 0.5f, 0.0f, 0, 0, 0, 2.5f, 0, 1, 0.0f, 0.35f, 0.20f, 0x64748b);

    if (archetypeCode == PREFAB_JOGLO_PENDOPO) {
        // Nusantara Joglo: open Soko Guru colonnade + raised core inner hall + two-tier Emper & Brunjung roof + Mustaka
        qBox(w * 0.62f, bodyH, d * 0.62f, 0.0f, plinthH + bodyH * 0.5f, -d * 0.10f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.18f, 0xf4f1ea);
        // Perimeter Soko Guru teak columns
        for (int ix = -1; ix <= 1; ++ix) {
            for (int iz = -1; iz <= 1; ++iz) {
                if (ix == 0 && iz == 0) continue;
                qBox(0.32f, bodyH, 0.32f, static_cast<float>(ix) * (w * 0.44f), plinthH + bodyH * 0.5f, static_cast<float>(iz) * (d * 0.44f),
                     0, 0, 0, 2.0f, 2, 1, plinthH, 0.30f, 0.16f, 0x78350f);
            }
        }
        qFrustum(w + 1.4f, d + 1.4f, w * 0.48f, d * 0.48f, roofBaseY, 1.55f, 1, 0x9a3412);
        qFrustum(w * 0.50f, d * 0.50f, 0.45f, 0.45f, roofBaseY + 1.45f, 2.25f, 1, 0x7c2d12);
        qCyl(0.06f, 0.18f, 0.55f, 8, 0.0f, roofBaseY + 3.95f, 0.0f, 2, 0xb45309);
    } else if (archetypeCode == PREFAB_RUKO_MALIOBORO) {
        // Colonial Arcade Shophouse: ground colonnade + upper balconies + parapet signage fascia
        qBox(w, bodyH, d - 1.2f, 0.0f, plinthH + bodyH * 0.5f, -0.55f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.18f, 0xf5f5f4);
        // Arcade columns & upper cantilevered balcony deck
        const int cols = maxi(2, mini(5, static_cast<int32_t>(floorf_fast(w / 2.5f)) + 1));
        for (int c = 0; c < cols; ++c) {
            const float cx = -w * 0.45f + (static_cast<float>(c) / static_cast<float>(cols - 1)) * (w * 0.90f);
            qBox(0.35f, fh, 0.35f, cx, plinthH + fh * 0.5f, d * 0.5f - 0.18f, 0, 0, 0, 2.0f, 0, 1, plinthH, 0.35f, 0.16f, 0xe2e8f0);
        }
        for (int f = 1; f < fl; ++f) {
            const float by = plinthH + static_cast<float>(f) * fh;
            qBox(w + 0.15f, 0.18f, 1.25f, 0.0f, by, d * 0.5f - 0.05f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x94a3b8);
            qBox(w + 0.12f, 0.95f, 0.05f, 0.0f, by + 0.52f, d * 0.5f + 0.54f, 0, 0, 0, 1.0f, 3, 0, 0, 0, 0, 0x93c5fd);
        }
        qBox(w + 0.2f, 0.55f, 0.28f, 0.0f, roofBaseY + 0.275f, d * 0.5f - 0.55f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x1e3a5f);
        qFrustum(w + 0.4f, d + 0.2f, w * 0.35f, 0.25f, roofBaseY, 1.95f, 1, 0x9a3412);
        queueFacadeWindowGrid(w * 0.85f, d * 0.5f - 1.15f, 1.0f, plinthH, fl, fh, 3, 2);
    } else if (archetypeCode == PREFAB_VILLA_BERTINGKAT) {
        // Tropical Two-Wing Villa with Timber Sun Louvers & Poolside Deck
        qBox(w * 0.72f, bodyH, d * 0.65f, -w * 0.12f, plinthH + bodyH * 0.5f, -d * 0.12f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.18f, 0xf4f1ea);
        qBox(w * 0.48f, fh, d * 0.72f, w * 0.24f, plinthH + bodyH - fh * 0.5f, d * 0.10f, 0, 0, 0, 3.0f, 0, 0, 0, 0, 0, 0xe7dfd2);
        qBox(w * 0.52f, 0.14f, d * 0.36f, w * 0.22f, plinthH + 0.07f, d * 0.34f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x9a3412);
        qFrustum(w * 0.84f, d * 0.76f, w * 0.25f, 0.25f, roofBaseY, 1.75f, 1, 0x7c2d12);
        queueFacadeWindowGrid(w * 0.62f, -d * 0.12f + d * 0.325f, 1.0f, plinthH, fl, fh, 3, 2);
    } else if (archetypeCode == PREFAB_KANTOR_PODIUM || archetypeCode == PREFAB_MENARA_APARTEMEN) {
        // Commercial Podium-Tower or High-Rise Balcony Tower
        const int podFl = maxi(1, mini(2, fl - 1));
        const float podH = static_cast<float>(podFl) * fh;
        qBox(w, podH, d, 0.0f, plinthH + podH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.20f, 0xe2e8f0);
        const float towerH = maxf(fh, bodyH - podH);
        const uint32_t towerCol = (archetypeCode == PREFAB_KANTOR_PODIUM) ? 0xcbd5e1 : 0xf1f5f9;
        qBox(w * 0.74f, towerH, d * 0.72f, 0.0f, plinthH + podH + towerH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 0, 0, 0, 0, towerCol);
        // Roof slab cap (Range 1) + crown mechanical louvered screen (Range 2)
        qBox(w * 0.76f, 0.24f, d * 0.74f, 0.0f, roofBaseY + 0.12f, 0.0f, 0, 0, 0, 2.0f, 1, 0, 0, 0, 0, 0x64748b);
        qBox(w * 0.55f, 1.35f, d * 0.52f, 0.0f, roofBaseY + 0.80f, 0.0f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x334155);
        queueFacadeWindowGrid(w * 0.70f, d * 0.36f, 1.0f, plinthH + podH, maxi(1, fl - podFl), fh, 3, 2);
        queueFacadeWindowGrid(w * 0.70f, -d * 0.36f, -1.0f, plinthH + podH, maxi(1, fl - podFl), fh, 3, 2);
    } else if (archetypeCode == PREFAB_MASJID_NUSANTARA) {
        // Nusantara Tiered Mosque with Corner Minarets & Serambi Colonnade
        qBox(w, bodyH, d, 0.0f, plinthH + bodyH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.18f, 0xf8fafc);
        qFrustum(w + 1.2f, d + 1.2f, w * 0.65f, d * 0.65f, roofBaseY, 1.45f, 1, 0x14532d);
        qFrustum(w * 0.66f, d * 0.66f, w * 0.35f, d * 0.35f, roofBaseY + 1.40f, 1.50f, 1, 0x166534);
        qFrustum(w * 0.36f, d * 0.36f, 0.40f, 0.40f, roofBaseY + 2.85f, 1.75f, 2, 0xb45309);
        const float mx[4] = {-w * 0.48f, w * 0.48f, -w * 0.48f, w * 0.48f};
        const float mz[4] = {-d * 0.48f, -d * 0.48f, d * 0.48f, d * 0.48f};
        for (int m = 0; m < 4; ++m) {
            qCyl(0.32f, 0.40f, bodyH + 3.2f, 10, mx[m], plinthH + (bodyH + 3.2f) * 0.5f, mz[m], 0, 0xf1f5f9);
            qCyl(0.05f, 0.35f, 1.10f, 10, mx[m], plinthH + bodyH + 3.75f, mz[m], 2, 0xb45309);
        }
    } else if (archetypeCode == PREFAB_PASAR_RAKYAT || archetypeCode == PREFAB_STASIUN_HERITAGE) {
        // Wide-Span Sawtooth / Vaulted Market or Train Concourse with Platform Canopies
        qBox(w, bodyH, d * 0.80f, 0.0f, plinthH + bodyH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.18f, 0xe7dfd2);
        const int bays = 3;
        const float bayD = (d * 0.84f) / static_cast<float>(bays);
        for (int b = 0; b < bays; ++b) {
            const float bz = -d * 0.42f + (static_cast<float>(b) + 0.5f) * bayD;
            qBox(w + 1.2f, 1.25f, bayD * 0.92f, 0.0f, roofBaseY + 0.45f, bz, 0.32f, 0, 0, 2.0f, 1, 0, 0, 0, 0, 0x9a3412);
        }
        qBox(w + 1.6f, 0.16f, 2.2f, 0.0f, plinthH + 2.8f,  d * 0.48f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x1e3a5f);
        qBox(w + 1.6f, 0.16f, 2.2f, 0.0f, plinthH + 2.8f, -d * 0.48f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x1e3a5f);
    } else {
        // Minimalis Tropis (0) or Sekolah Courtyard (8) with Pelana / Hip Roof & Carport Porch
        qBox(w, bodyH, d, 0.0f, plinthH + bodyH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 1, plinthH, 0.35f, 0.18f, 0xf4f1ea);
        qBox(w * 0.38f, 0.14f, 2.6f, -w * 0.25f, plinthH + 2.65f, d * 0.5f + 1.25f, 0, 0, 0, 2.0f, 2, 0, 0, 0, 0, 0x334155);
        qCyl(0.10f, 0.12f, 2.60f, 8, -w * 0.40f, plinthH + 1.30f, d * 0.5f + 2.40f, 2, 0x334155);
        qFrustum(w + 1.2f, d + 1.2f, 0.35f, maxf(1.5f, d * 0.60f), roofBaseY, 2.35f, 1, 0x9a3412);
        queueFacadeWindowGrid(w * 0.85f, d * 0.5f, 1.0f, plinthH, fl, fh, 3, 2);
        queueFacadeWindowGrid(w * 0.85f, -d * 0.5f, -1.0f, plinthH, fl, fh, 3, 2);
    }

    // Flush batched primitives strictly ordered by material sub-range index 0..3
    for (int32_t r = 0; r < PREFAB_SUB_RANGES; ++r) {
        rangeStart[r] = outIndexCount;
        for (int32_t i = 0; i < boxCnt; ++i) {
            if (qBoxes[i].rangeIdx == r) emitBox(qBoxes[i]);
        }
        for (int32_t i = 0; i < frustCnt; ++i) {
            if (qFrusts[i].rangeIdx == r) emitFrustum(qFrusts[i]);
        }
        for (int32_t i = 0; i < cylCnt; ++i) {
            if (qCyls[i].rangeIdx == r) emitCyl(qCyls[i]);
        }
        rangeCount[r] = outIndexCount - rangeStart[r];
    }
    return outIndexCount;
}

} // namespace arscity::buildings
