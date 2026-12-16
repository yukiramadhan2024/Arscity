#include "core/buildings/RoofEquipmentMeshKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void RoofEquipmentMeshKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    outUnitCount = 0;
    opCount = 0;
    for (int32_t r = 0; r < ROOFEQ_SUB_RANGES; ++r) {
        rangeStart[r] = 0;
        rangeCount[r] = 0;
    }
}

void RoofEquipmentMeshKernel::queueBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rotX, float rotY,
    uint8_t range, uint32_t rgbHex
) noexcept {
    if (opCount >= MAX_EQ_OPS) return;
    EqOp& op = ops[opCount++];
    op.kind = 0;
    op.range = range;
    op.w = w; op.h = h; op.d = d;
    op.cx = cx; op.cy = cy; op.cz = cz;
    op.rotX = rotX; op.rotY = rotY;
    op.rgbHex = rgbHex;
}

void RoofEquipmentMeshKernel::queueCyl(
    float rTop, float rBot, float h, int32_t segs,
    float cx, float cy, float cz,
    uint8_t range, uint32_t rgbHex
) noexcept {
    if (opCount >= MAX_EQ_OPS) return;
    EqOp& op = ops[opCount++];
    op.kind = 1;
    op.range = range;
    op.rTop = rTop; op.rBot = rBot; op.h = h;
    op.segs = maxi(6, mini(24, segs));
    op.cx = cx; op.cy = cy; op.cz = cz;
    op.rotX = 0.0f; op.rotY = 0.0f;
    op.rgbHex = rgbHex;
}

void RoofEquipmentMeshKernel::appendBoxOp(const EqOp& op) noexcept {
    if (outVertCount + 24 > MAX_ROOFEQ_VERTS || outIndexCount + 36 > MAX_ROOFEQ_INDICES) return;
    const float cr = static_cast<float>((op.rgbHex >> 16) & 0xFFu) / 255.0f;
    const float cg = static_cast<float>((op.rgbHex >> 8) & 0xFFu) / 255.0f;
    const float cb = static_cast<float>(op.rgbHex & 0xFFu) / 255.0f;

    const float hw = op.w * 0.5f, hh = op.h * 0.5f, hd = op.d * 0.5f;
    const float cx = cosf_det(op.rotX), sx = sinf_det(op.rotX);
    const float cy = cosf_det(op.rotY), sy = sinf_det(op.rotY);

    auto xformP = [&](float lx, float ly, float lz, float& wx, float& wy, float& wz) noexcept {
        // Rotate around X then Y
        const float y1 = ly * cx - lz * sx;
        const float z1 = ly * sx + lz * cx;
        wx = op.cx + (lx * cy + z1 * sy);
        wy = op.cy + y1;
        wz = op.cz + (-lx * sy + z1 * cy);
    };
    auto xformN = [&](float lx, float ly, float lz, float& wx, float& wy, float& wz) noexcept {
        const float y1 = ly * cx - lz * sx;
        const float z1 = ly * sx + lz * cx;
        wx = lx * cy + z1 * sy;
        wy = y1;
        wz = -lx * sy + z1 * cy;
    };

    struct FaceSpec {
        float n[3];
        float p[4][3];
        float uw, vh;
    };
    const FaceSpec faces[6] = {
        {{0, 0, 1},  {{-hw,-hh, hd},{ hw,-hh, hd},{ hw, hh, hd},{-hw, hh, hd}}, op.w, op.h},
        {{0, 0,-1},  {{ hw,-hh,-hd},{-hw,-hh,-hd},{-hw, hh,-hd},{ hw, hh,-hd}}, op.w, op.h},
        {{1, 0, 0},  {{ hw,-hh, hd},{ hw,-hh,-hd},{ hw, hh,-hd},{ hw, hh, hd}}, op.d, op.h},
        {{-1,0, 0},  {{-hw,-hh,-hd},{-hw,-hh, hd},{-hw, hh, hd},{-hw, hh,-hd}}, op.d, op.h},
        {{0, 1, 0},  {{-hw, hh, hd},{ hw, hh, hd},{ hw, hh,-hd},{-hw, hh,-hd}}, op.w, op.d},
        {{0,-1, 0},  {{-hw,-hh,-hd},{ hw,-hh,-hd},{ hw,-hh, hd},{-hw,-hh, hd}}, op.w, op.d},
    };
    const float quadU[4] = {0.0f, 1.0f, 1.0f, 0.0f};
    const float quadV[4] = {0.0f, 0.0f, 1.0f, 1.0f};

    for (int f = 0; f < 6; ++f) {
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        float wnx, wny, wnz;
        xformN(faces[f].n[0], faces[f].n[1], faces[f].n[2], wnx, wny, wnz);
        for (int c = 0; c < 4; ++c) {
            float wx, wy, wz;
            xformP(faces[f].p[c][0], faces[f].p[c][1], faces[f].p[c][2], wx, wy, wz);
            const int32_t vi = outVertCount++;
            positions[vi * 3 + 0] = wx; positions[vi * 3 + 1] = wy; positions[vi * 3 + 2] = wz;
            normals[vi * 3 + 0] = wnx; normals[vi * 3 + 1] = wny; normals[vi * 3 + 2] = wnz;
            uvs[vi * 2 + 0] = quadU[c] * maxf(0.1f, faces[f].uw * 0.5f);
            uvs[vi * 2 + 1] = quadV[c] * maxf(0.1f, faces[f].vh * 0.5f);
            colors[vi * 3 + 0] = cr; colors[vi * 3 + 1] = cg; colors[vi * 3 + 2] = cb;
        }
        indices[outIndexCount++] = base + 0; indices[outIndexCount++] = base + 1; indices[outIndexCount++] = base + 2;
        indices[outIndexCount++] = base + 0; indices[outIndexCount++] = base + 2; indices[outIndexCount++] = base + 3;
    }
}

void RoofEquipmentMeshKernel::appendCylOp(const EqOp& op) noexcept {
    const int32_t segs = op.segs;
    const int32_t needV = (segs + 1) * 4 + 2;
    const int32_t needI = segs * 12;
    if (outVertCount + needV > MAX_ROOFEQ_VERTS || outIndexCount + needI > MAX_ROOFEQ_INDICES) return;

    const float cr = static_cast<float>((op.rgbHex >> 16) & 0xFFu) / 255.0f;
    const float cg = static_cast<float>((op.rgbHex >> 8) & 0xFFu) / 255.0f;
    const float cb = static_cast<float>(op.rgbHex & 0xFFu) / 255.0f;

    const float hh = op.h * 0.5f;
    const float slopeY = (op.rBot - op.rTop) / maxf(0.05f, op.h);
    const uint32_t sideBase = static_cast<uint32_t>(outVertCount);

    for (int32_t i = 0; i <= segs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(segs);
        const float th = u * TWO_PI;
        const float st = sinf_det(th), ct = cosf_det(th);
        const float nl = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        const float nx = st / nl, ny = slopeY / nl, nz = ct / nl;

        const int32_t vt = outVertCount++;
        positions[vt * 3 + 0] = op.cx + op.rTop * st;
        positions[vt * 3 + 1] = op.cy + hh;
        positions[vt * 3 + 2] = op.cz + op.rTop * ct;
        normals[vt * 3 + 0] = nx; normals[vt * 3 + 1] = ny; normals[vt * 3 + 2] = nz;
        uvs[vt * 2 + 0] = u * 2.0f; uvs[vt * 2 + 1] = 1.0f;
        colors[vt * 3 + 0] = cr; colors[vt * 3 + 1] = cg; colors[vt * 3 + 2] = cb;

        const int32_t vb = outVertCount++;
        positions[vb * 3 + 0] = op.cx + op.rBot * st;
        positions[vb * 3 + 1] = op.cy - hh;
        positions[vb * 3 + 2] = op.cz + op.rBot * ct;
        normals[vb * 3 + 0] = nx; normals[vb * 3 + 1] = ny; normals[vb * 3 + 2] = nz;
        uvs[vb * 2 + 0] = u * 2.0f; uvs[vb * 2 + 1] = 0.0f;
        colors[vb * 3 + 0] = cr; colors[vb * 3 + 1] = cg; colors[vb * 3 + 2] = cb;
    }

    for (int32_t i = 0; i < segs; ++i) {
        const uint32_t t0 = sideBase + static_cast<uint32_t>(i * 2);
        const uint32_t b0 = t0 + 1;
        const uint32_t t1 = t0 + 2;
        const uint32_t b1 = t0 + 3;
        indices[outIndexCount++] = t0; indices[outIndexCount++] = b0; indices[outIndexCount++] = t1;
        indices[outIndexCount++] = t1; indices[outIndexCount++] = b0; indices[outIndexCount++] = b1;
    }

    // Top and bottom flat caps
    const uint32_t topCenter = static_cast<uint32_t>(outVertCount++);
    positions[topCenter * 3 + 0] = op.cx; positions[topCenter * 3 + 1] = op.cy + hh; positions[topCenter * 3 + 2] = op.cz;
    normals[topCenter * 3 + 0] = 0; normals[topCenter * 3 + 1] = 1; normals[topCenter * 3 + 2] = 0;
    uvs[topCenter * 2 + 0] = 0.5f; uvs[topCenter * 2 + 1] = 0.5f;
    colors[topCenter * 3 + 0] = cr; colors[topCenter * 3 + 1] = cg; colors[topCenter * 3 + 2] = cb;

    const uint32_t botCenter = static_cast<uint32_t>(outVertCount++);
    positions[botCenter * 3 + 0] = op.cx; positions[botCenter * 3 + 1] = op.cy - hh; positions[botCenter * 3 + 2] = op.cz;
    normals[botCenter * 3 + 0] = 0; normals[botCenter * 3 + 1] = -1; normals[botCenter * 3 + 2] = 0;
    uvs[botCenter * 2 + 0] = 0.5f; uvs[botCenter * 2 + 1] = 0.5f;
    colors[botCenter * 3 + 0] = cr; colors[botCenter * 3 + 1] = cg; colors[botCenter * 3 + 2] = cb;

    const uint32_t capRing = static_cast<uint32_t>(outVertCount);
    for (int32_t i = 0; i <= segs; ++i) {
        const float th = (static_cast<float>(i) / static_cast<float>(segs)) * TWO_PI;
        const float st = sinf_det(th), ct = cosf_det(th);

        const int32_t vt = outVertCount++;
        positions[vt * 3 + 0] = op.cx + op.rTop * st; positions[vt * 3 + 1] = op.cy + hh; positions[vt * 3 + 2] = op.cz + op.rTop * ct;
        normals[vt * 3 + 0] = 0; normals[vt * 3 + 1] = 1; normals[vt * 3 + 2] = 0;
        uvs[vt * 2 + 0] = 0.5f + 0.5f * st; uvs[vt * 2 + 1] = 0.5f + 0.5f * ct;
        colors[vt * 3 + 0] = cr; colors[vt * 3 + 1] = cg; colors[vt * 3 + 2] = cb;

        const int32_t vb = outVertCount++;
        positions[vb * 3 + 0] = op.cx + op.rBot * st; positions[vb * 3 + 1] = op.cy - hh; positions[vb * 3 + 2] = op.cz + op.rBot * ct;
        normals[vb * 3 + 0] = 0; normals[vb * 3 + 1] = -1; normals[vb * 3 + 2] = 0;
        uvs[vb * 2 + 0] = 0.5f + 0.5f * st; uvs[vb * 2 + 1] = 0.5f + 0.5f * ct;
        colors[vb * 3 + 0] = cr; colors[vb * 3 + 1] = cg; colors[vb * 3 + 2] = cb;
    }
    for (int32_t i = 0; i < segs; ++i) {
        const uint32_t r0 = capRing + static_cast<uint32_t>(i * 2);
        indices[outIndexCount++] = topCenter; indices[outIndexCount++] = r0 + 2; indices[outIndexCount++] = r0;
        indices[outIndexCount++] = botCenter; indices[outIndexCount++] = r0 + 1; indices[outIndexCount++] = r0 + 3;
    }
}

void RoofEquipmentMeshKernel::addChillerCluster(float ox, float baseY, float oz, float spanX, float spanZ) noexcept {
    const int32_t count = (spanX >= 6.0f) ? 2 : 1;
    const float uW = minf(2.4f, spanX / static_cast<float>(count) - 0.6f);
    const float uD = minf(1.8f, spanZ - 0.5f);
    for (int32_t i = 0; i < count; ++i) {
        const float cx = (count == 1) ? ox : (ox - spanX * 0.24f + static_cast<float>(i) * (spanX * 0.48f));
        // Concrete vibration plinth (Range 2)
        queueBox(uW + 0.24f, 0.16f, uD + 0.24f, cx, baseY + 0.08f, oz, 0.0f, 0.0f, 2, 0x94A3B8u);
        // Galvanized sheet steel chiller housing (Range 0)
        queueBox(uW, 1.05f, uD, cx, baseY + 0.685f, oz, 0.0f, 0.0f, 0, 0xCBD5E1u);
        // Dark louver grille band
        queueBox(uW * 0.90f, 0.65f, uD + 0.03f, cx, baseY + 0.685f, oz, 0.0f, 0.0f, 0, 0x475569u);
        // Twin top condenser fan shrouds
        const float fanOffset = uW * 0.25f;
        queueCyl(0.32f, 0.34f, 0.14f, 10, cx - fanOffset, baseY + 1.28f, oz, 0, 0x334155u);
        queueCyl(0.32f, 0.34f, 0.14f, 10, cx + fanOffset, baseY + 1.28f, oz, 0, 0x334155u);
        ++outUnitCount;
    }
    // Insulated main supply duct manifold connecting units
    queueBox(spanX * 0.72f, 0.32f, 0.36f, ox, baseY + 0.34f, oz + uD * 0.5f + 0.26f, 0.0f, 0.0f, 0, 0x94A3B8u);
}

void RoofEquipmentMeshKernel::addSolarArray(float ox, float baseY, float oz, float spanX, float spanZ) noexcept {
    const int32_t rows = maxi(1, mini(4, static_cast<int32_t>(floorf_fast(spanZ / 1.9f))));
    const int32_t cols = maxi(1, mini(5, static_cast<int32_t>(floorf_fast(spanX / 1.45f))));
    const float panelW = minf(1.25f, (spanX / static_cast<float>(cols)) - 0.16f);
    const float panelD = 1.45f;
    const float tiltRad = 15.0f * (PI / 180.0f);

    for (int32_t r = 0; r < rows; ++r) {
        const float rz = oz - spanZ * 0.5f + (static_cast<float>(r) + 0.5f) * (spanZ / static_cast<float>(rows));
        // Longitudinal aluminum mounting rails
        queueBox(spanX * 0.90f, 0.08f, 0.10f, ox, baseY + 0.18f, rz - 0.25f, 0.0f, 0.0f, 0, 0xCBD5E1u);
        queueBox(spanX * 0.90f, 0.08f, 0.10f, ox, baseY + 0.42f, rz + 0.25f, 0.0f, 0.0f, 0, 0xCBD5E1u);
        for (int32_t c = 0; c < cols; ++c) {
            const float cx = ox - spanX * 0.5f + (static_cast<float>(c) + 0.5f) * (spanX / static_cast<float>(cols));
            // Aluminum leg struts & concrete ballast shoes
            queueBox(0.18f, 0.08f, 0.22f, cx, baseY + 0.04f, rz, 0.0f, 0.0f, 2, 0x94A3B8u);
            // Tilted photovoltaic silicon panel (Range 1: solar glass)
            queueBox(panelW, 0.05f, panelD, cx, baseY + 0.34f, rz, -tiltRad, 0.0f, 1, 0x1E3A5Fu);
        }
        ++outUnitCount;
    }
}

void RoofEquipmentMeshKernel::addWaterTankTower(float ox, float baseY, float oz, float scale) noexcept {
    const float s = clampf(scale, 0.65f, 1.45f);
    const float frameW = 1.60f * s;
    const float standH = 1.40f * s;
    // Concrete base pad (Range 2)
    queueBox(frameW + 0.35f, 0.16f, frameW + 0.35f, ox, baseY + 0.08f, oz, 0.0f, 0.0f, 2, 0x94A3B8u);
    // 4 steel angle-iron legs (Range 0)
    const float legOff = frameW * 0.42f;
    for (int lx = -1; lx <= 1; lx += 2) {
        for (int lz = -1; lz <= 1; lz += 2) {
            queueBox(0.10f * s, standH, 0.10f * s, ox + static_cast<float>(lx) * legOff, baseY + 0.16f + standH * 0.5f, oz + static_cast<float>(lz) * legOff, 0.0f, 0.0f, 0, 0x334155u);
        }
    }
    // Tank support deck
    queueBox(frameW, 0.10f * s, frameW, ox, baseY + 0.16f + standH, oz, 0.0f, 0.0f, 0, 0x475569u);
    // Stainless steel / matte coastal water tank cylinder (Range 0)
    const float tankR = 0.62f * s;
    const float tankH = 1.45f * s;
    queueCyl(tankR * 0.96f, tankR, tankH, 14, ox, baseY + 0.21f + standH + tankH * 0.5f, oz, 0, 0xE2E8F0u);
    // Conical top cap
    queueCyl(0.18f * s, tankR * 0.98f, 0.26f * s, 14, ox, baseY + 0.21f + standH + tankH + 0.13f * s, oz, 0, 0xCBD5E1u);
    ++outUnitCount;
}

void RoofEquipmentMeshKernel::addElevatorPenthouse(float ox, float baseY, float oz, float pw, float pd, float ph) noexcept {
    // Concrete curb plinth (Range 2)
    queueBox(pw + 0.3f, 0.18f, pd + 0.3f, ox, baseY + 0.09f, oz, 0.0f, 0.0f, 2, 0x94A3B8u);
    // Insulated penthouse enclosure (Range 0)
    queueBox(pw, ph, pd, ox, baseY + 0.18f + ph * 0.5f, oz, 0.0f, 0.0f, 0, 0xE2E8F0u);
    // Coping overhang roof cap
    queueBox(pw + 0.28f, 0.16f, pd + 0.28f, ox, baseY + 0.18f + ph + 0.08f, oz, 0.0f, 0.0f, 2, 0x64748Bu);
    // Steel maintenance hatch door + intake louver strip
    queueBox(0.90f, 1.85f, 0.08f, ox, baseY + 0.18f + 0.95f, oz + pd * 0.5f + 0.02f, 0.0f, 0.0f, 0, 0x475569u);
    queueBox(pw * 0.65f, 0.48f, 0.06f, ox, baseY + 0.18f + ph * 0.72f, oz - pd * 0.5f - 0.02f, 0.0f, 0.0f, 0, 0x334155u);
    ++outUnitCount;
}

void RoofEquipmentMeshKernel::addHelipadDeck(float ox, float baseY, float oz, float radius) noexcept {
    const float r = clampf(radius, 2.2f, 5.5f);
    // Elevated concrete circular pad (Range 2)
    queueCyl(r, r + 0.18f, 0.24f, 18, ox, baseY + 0.12f, oz, 2, 0x475569u);
    // Safety H marking in matte amber/pastel yellow & outer ring (Range 3)
    const float hBarLen = r * 0.88f;
    const float hHalfW = r * 0.26f;
    queueBox(0.24f, 0.04f, hBarLen, ox - hHalfW, baseY + 0.25f, oz, 0.0f, 0.0f, 3, 0xFBBF24u);
    queueBox(0.24f, 0.04f, hBarLen, ox + hHalfW, baseY + 0.25f, oz, 0.0f, 0.0f, 3, 0xFBBF24u);
    queueBox(hHalfW * 2.0f, 0.04f, 0.24f, ox, baseY + 0.25f, oz, 0.0f, 0.0f, 3, 0xFBBF24u);
    // Windsock mast off edge (Range 0 + Range 3 windsock cone)
    queueCyl(0.05f, 0.07f, 2.4f, 8, ox + r * 0.92f, baseY + 1.2f, oz - r * 0.45f, 0, 0xCBD5E1u);
    queueBox(0.65f, 0.22f, 0.22f, ox + r * 0.92f + 0.32f, baseY + 2.30f, oz - r * 0.45f, 0.0f, 0.0f, 3, 0xFC8296u);
    ++outUnitCount;
}

void RoofEquipmentMeshKernel::addSkylightsAndTelecom(float ox, float baseY, float oz, float spanX, float spanZ) noexcept {
    // Double skylight monitor curb (Range 2 concrete curb + Range 1 glazing + Range 0 mullions)
    const float sW = minf(3.2f, spanX * 0.65f);
    const float sD = minf(2.0f, spanZ * 0.60f);
    queueBox(sW + 0.24f, 0.24f, sD + 0.24f, ox, baseY + 0.12f, oz, 0.0f, 0.0f, 2, 0xCBD5E1u);
    queueBox(sW, 0.10f, sD * 0.55f, ox, baseY + 0.34f, oz + sD * 0.22f, 0.26f, 0.0f, 1, 0x7DD3FCu);
    queueBox(sW, 0.10f, sD * 0.55f, ox, baseY + 0.34f, oz - sD * 0.22f, -0.26f, 0.0f, 1, 0x7DD3FCu);
    // Slender architectural monopole telecom mast + lightning rod finial
    const float mastX = ox + spanX * 0.38f;
    const float mastZ = oz - spanZ * 0.34f;
    queueBox(0.65f, 0.16f, 0.65f, mastX, baseY + 0.08f, mastZ, 0.0f, 0.0f, 2, 0x94A3B8u);
    queueCyl(0.08f, 0.14f, 4.2f, 10, mastX, baseY + 2.26f, mastZ, 0, 0xE2E8F0u);
    queueBox(0.22f, 0.72f, 0.14f, mastX + 0.22f, baseY + 3.65f, mastZ, 0.0f, 0.0f, 0, 0xF8FAFCu);
    queueBox(0.22f, 0.72f, 0.14f, mastX - 0.22f, baseY + 3.65f, mastZ, 0.0f, 0.0f, 0, 0xF8FAFCu);
    queueCyl(0.02f, 0.04f, 0.80f, 6, mastX, baseY + 4.76f, mastZ, 3, 0xFC8296u);
    outUnitCount += 2;
}

int32_t RoofEquipmentMeshKernel::buildEquipmentPack(
    int32_t presetCode,
    float roofW,
    float roofD,
    float roofBaseY,
    uint32_t seed
) noexcept {
    reset();
    const float safeW = maxf(3.0f, roofW - 2.0f);
    const float safeD = maxf(3.0f, roofD - 2.0f);
    const float jitter = static_cast<float>(seed & 3u) * 0.12f;

    if (presetCode == ROOFEQ_HVAC_CHILLERS) {
        addChillerCluster(0.0f, roofBaseY, 0.0f, safeW * 0.78f, safeD * 0.68f);
    } else if (presetCode == ROOFEQ_SOLAR_PV_ARRAY) {
        addSolarArray(0.0f, roofBaseY, 0.0f, safeW * 0.85f, safeD * 0.82f);
    } else if (presetCode == ROOFEQ_WATER_TOWER) {
        addWaterTankTower(0.0f, roofBaseY, 0.0f, minf(safeW, safeD) * 0.24f);
    } else if (presetCode == ROOFEQ_ELEVATOR_PENTHOUSE) {
        addElevatorPenthouse(0.0f, roofBaseY, 0.0f, minf(4.2f, safeW * 0.55f), minf(3.6f, safeD * 0.55f), 2.65f);
    } else if (presetCode == ROOFEQ_HELIPAD_DECK) {
        addHelipadDeck(0.0f, roofBaseY, 0.0f, minf(safeW, safeD) * 0.42f);
    } else if (presetCode == ROOFEQ_SKYLIGHT_TELECOM) {
        addSkylightsAndTelecom(0.0f, roofBaseY, 0.0f, safeW * 0.80f, safeD * 0.80f);
    } else {
        // ROOFEQ_FULL_COMMERCIAL: Non-overlapping zoned rooftop layout cleanly within (roofW - 2m) x (roofD - 2m)
        const float qX = safeW * 0.24f;
        const float qZ = safeD * 0.24f;
        addElevatorPenthouse(-qX, roofBaseY, -qZ, minf(3.2f, safeW * 0.36f), minf(2.8f, safeD * 0.36f), 2.5f);
        addChillerCluster(qX + jitter * 0.2f, roofBaseY, -qZ, safeW * 0.38f, safeD * 0.36f);
        addSolarArray(-qX * 0.35f, roofBaseY, qZ, safeW * 0.46f, safeD * 0.36f);
        addWaterTankTower(qX, roofBaseY, qZ, clampf(minf(safeW, safeD) * 0.14f, 0.65f, 1.15f));
    }

    // Emit buffered operations grouped cleanly into ranges 0..3 so draw calls remain minimal
    for (int32_t r = 0; r < ROOFEQ_SUB_RANGES; ++r) {
        rangeStart[r] = outIndexCount;
        for (int32_t i = 0; i < opCount; ++i) {
            if (ops[i].range != r) continue;
            if (ops[i].kind == 0) appendBoxOp(ops[i]);
            else appendCylOp(ops[i]);
        }
        rangeCount[r] = outIndexCount - rangeStart[r];
    }

    return outIndexCount;
}

} // namespace arscity::buildings
