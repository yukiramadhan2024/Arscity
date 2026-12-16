#include "core/buildings/InteriorGeometryKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void InteriorGeometryKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int i = 0; i < INT_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t InteriorGeometryKernel::pushVertex(
    float px, float py, float pz,
    float nx, float ny, float nz,
    float u, float v,
    float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_INT_VERTS) return MAX_INT_VERTS - 1;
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

void InteriorGeometryKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_INT_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void InteriorGeometryKernel::appendBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rx, float uvScale,
    int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening,
    uint32_t tintHex
) noexcept {
    const float cr = static_cast<float>((tintHex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((tintHex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(tintHex & 0xFF) / 255.0f;

    const float hx = w * 0.5f, hy = h * 0.5f, hz = d * 0.5f;
    const float cxr = cosf_det(rx), sxr = sinf_det(rx);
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
        if (outVertCount + 4 > MAX_INT_VERTS || outIndexCount + 6 > MAX_INT_INDICES) return;
        const float lnx = faces[f].n[0];
        const float lny = faces[f].n[1] * cxr - faces[f].n[2] * sxr;
        const float lnz = faces[f].n[1] * sxr + faces[f].n[2] * cxr;

        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            const float lx = faces[f].p[k][0];
            const float ly = faces[f].p[k][1];
            const float lz = faces[f].p[k][2];
            const float ry = ly * cxr - lz * sxr;
            const float rz = ly * sxr + lz * cxr;
            const float wx = cx + lx;
            const float wy = cy + ry;
            const float wz = cz + rz;

            float u = 0.0f, v = 0.0f;
            if (faces[f].axis == 1) { u = wx * invUv; v = wz * invUv; }
            else if (faces[f].axis == 0) { u = wz * invUv; v = wy * invUv; }
            else { u = wx * invUv; v = wy * invUv; }

            float shade = 1.0f;
            if (applyAO && aoFadeH > 1e-4f) {
                const float t = clampf((wy - aoMinY) / aoFadeH, 0.0f, 1.0f);
                shade = lerpf(1.0f - aoDarkening, 1.0f, t);
            }
            pushVertex(wx, wy, wz, lnx, lny, lnz, u, v, cr * shade, cg * shade, cb * shade);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

int32_t InteriorGeometryKernel::buildRoomShell(
    float width, float depth, float floorY, float height,
    float wallInset, float slabThick, int32_t includeCoveCeiling
) noexcept {
    reset();
    // Enforce >= 0.18m pullback per side (+0.015m baseboard clearance) so no interior trim ever Z-fights exterior facade
    const float safeInset = maxf(0.18f, wallInset) + 0.015f;
    const float innerW = maxf(0.8f, width - safeInset * 2.0f);
    const float innerD = maxf(0.8f, depth - safeInset * 2.0f);
    const float h = maxf(2.2f, height);
    const float slabH = maxf(0.02f, slabThick);
    const float wallT = 0.12f;

    // Range 0: Honed terrazzo interior floor slab
    rangeStart[0] = outIndexCount;
    appendBox(innerW, slabH, innerD, 0.0f, floorY + slabH * 0.5f, 0.0f, 0.0f, 3.0f, 0, floorY, 0.25f, 0.0f, 0xf2efe8);
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: 4 inset interior plaster walls with soft Contact AO along floor baseboard line
    rangeStart[1] = outIndexCount;
    const float cyWall = floorY + h * 0.5f;
    const float northZ = -innerD * 0.5f + wallT * 0.5f;
    const float southZ =  innerD * 0.5f - wallT * 0.5f;
    const float westX  = -innerW * 0.5f + wallT * 0.5f;
    const float eastX  =  innerW * 0.5f - wallT * 0.5f;
    appendBox(innerW, h, wallT, 0.0f, cyWall, northZ, 0.0f, 3.0f, 1, floorY, 0.35f, 0.16f, 0xf4f1ea);
    appendBox(innerW, h, wallT, 0.0f, cyWall, southZ, 0.0f, 3.0f, 1, floorY, 0.35f, 0.16f, 0xf4f1ea);
    appendBox(wallT, h, maxf(0.4f, innerD - wallT * 2.0f), westX, cyWall, 0.0f, 0.0f, 3.0f, 1, floorY, 0.35f, 0.16f, 0xf4f1ea);
    appendBox(wallT, h, maxf(0.4f, innerD - wallT * 2.0f), eastX, cyWall, 0.0f, 0.0f, 3.0f, 1, floorY, 0.35f, 0.16f, 0xf4f1ea);
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Acoustic cove ceiling tray (pulls >= 0.18m inside roof deck)
    rangeStart[2] = outIndexCount;
    if (includeCoveCeiling) {
        const float ceilY = floorY + h - 0.05f;
        appendBox(innerW - 0.04f, 0.06f, innerD - 0.04f, 0.0f, ceilY, 0.0f, 0.0f, 3.0f, 0, ceilY, 0.2f, 0.0f, 0xfafaf8);
        // Perimeter cove drop molding
        appendBox(innerW - 0.04f, 0.10f, 0.18f, 0.0f, ceilY - 0.06f, -innerD * 0.5f + 0.11f, 0.0f, 3.0f, 0, 0, 0, 0, 0xede9e0);
        appendBox(innerW - 0.04f, 0.10f, 0.18f, 0.0f, ceilY - 0.06f,  innerD * 0.5f - 0.11f, 0.0f, 3.0f, 0, 0, 0, 0, 0xede9e0);
    }
    rangeCount[2] = outIndexCount - rangeStart[2];

    // Range 3: Warm teak 8cm perimeter baseboard skirting
    rangeStart[3] = outIndexCount;
    const float skH = 0.08f;
    const float skY = floorY + skH * 0.5f;
    appendBox(innerW - 0.02f, skH, wallT + 0.024f, 0.0f, skY, northZ, 0.0f, 3.0f, 1, floorY, skH, 0.15f, 0xdec09a);
    appendBox(innerW - 0.02f, skH, wallT + 0.024f, 0.0f, skY, southZ, 0.0f, 3.0f, 1, floorY, skH, 0.15f, 0xdec09a);
    appendBox(wallT + 0.024f, skH, maxf(0.3f, innerD - wallT * 2.0f), westX, skY, 0.0f, 0.0f, 3.0f, 1, floorY, skH, 0.15f, 0xdec09a);
    appendBox(wallT + 0.024f, skH, maxf(0.3f, innerD - wallT * 2.0f), eastX, skY, 0.0f, 0.0f, 3.0f, 1, floorY, skH, 0.15f, 0xdec09a);
    rangeCount[3] = outIndexCount - rangeStart[3];

    return outIndexCount;
}

int32_t InteriorGeometryKernel::buildPartitionWallWithPortal(
    float length, float baseY, float height, float thickness,
    float doorCenterRatio, float doorW, float doorH
) noexcept {
    reset();
    if (length < 0.1f) return 0;

    const float th = maxf(0.06f, thickness);
    const float h = maxf(1.8f, height);
    const float skH = 0.08f;

    if (doorW <= 0.1f || doorH <= 0.5f) {
        // Solid interior wall (Range 1 wall, Range 3 skirting) centered at X = [0 .. length]
        rangeStart[1] = outIndexCount;
        appendBox(length, h, th, length * 0.5f, baseY + h * 0.5f, 0.0f, 0.0f, 3.0f, 1, baseY, 0.30f, 0.15f, 0xf4f1ea);
        rangeCount[1] = outIndexCount - rangeStart[1];

        rangeStart[3] = outIndexCount;
        appendBox(length, skH, th + 0.024f, length * 0.5f, baseY + skH * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xdec09a);
        rangeCount[3] = outIndexCount - rangeStart[3];
        return outIndexCount;
    }

    const float effDoorW = minf(doorW, maxf(0.24f, length - 0.14f));
    const float effDoorH = minf(h - 0.18f, maxf(2.1f, doorH));
    const float halfClear = minf(length * 0.5f, effDoorW * 0.5f + 0.05f);
    const float doorCX = clampf(doorCenterRatio * length, halfClear, maxf(halfClear, length - halfClear));
    const float leftLen = maxf(0.0f, doorCX - effDoorW * 0.5f);
    const float rightStart = doorCX + effDoorW * 0.5f;
    const float rightLen = maxf(0.0f, length - rightStart);
    const float lintelH = maxf(0.0f, h - effDoorH);

    // Range 1: Wall slices & header lintel
    rangeStart[1] = outIndexCount;
    if (leftLen > 0.05f) {
        appendBox(leftLen, h, th, leftLen * 0.5f, baseY + h * 0.5f, 0.0f, 0.0f, 3.0f, 1, baseY, 0.30f, 0.15f, 0xf4f1ea);
    }
    if (rightLen > 0.05f) {
        appendBox(rightLen, h, th, rightStart + rightLen * 0.5f, baseY + h * 0.5f, 0.0f, 0.0f, 3.0f, 1, baseY, 0.30f, 0.15f, 0xf4f1ea);
    }
    if (lintelH > 0.05f) {
        appendBox(effDoorW, lintelH, th, doorCX, baseY + effDoorH + lintelH * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xf4f1ea);
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 3: Baseboard skirting & teak doorway jamb casing
    rangeStart[3] = outIndexCount;
    if (leftLen > 0.05f) {
        appendBox(leftLen, skH, th + 0.024f, leftLen * 0.5f, baseY + skH * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xdec09a);
    }
    if (rightLen > 0.05f) {
        appendBox(rightLen, skH, th + 0.024f, rightStart + rightLen * 0.5f, baseY + skH * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xdec09a);
    }
    const float jambT = 0.055f;
    appendBox(jambT, effDoorH, th + 0.03f, doorCX - effDoorW * 0.5f + jambT * 0.5f, baseY + effDoorH * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xa57e57);
    appendBox(jambT, effDoorH, th + 0.03f, doorCX + effDoorW * 0.5f - jambT * 0.5f, baseY + effDoorH * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xa57e57);
    appendBox(effDoorW + jambT * 2.0f, jambT, th + 0.03f, doorCX, baseY + effDoorH - jambT * 0.5f, 0.0f, 0.0f, 3.0f, 0, 0, 0, 0, 0xa57e57);
    rangeCount[3] = outIndexCount - rangeStart[3];

    return outIndexCount;
}

int32_t InteriorGeometryKernel::buildStaircaseFlight(
    float flightW, float runLen, float riseH, float baseY,
    int32_t stepCount, int32_t isLShaped
) noexcept {
    reset();
    const int32_t nSteps = maxi(4, mini(32, stepCount));
    const float fw = maxf(0.7f, flightW);
    const float rl = maxf(1.2f, runLen);
    const float rh = maxf(1.5f, riseH);
    const float stepRun = rl / static_cast<float>(nSteps);
    const float stepRise = rh / static_cast<float>(nSteps);

    // Range 0: Oak/Teak Treads & Solid Risers (climbing along +Z)
    rangeStart[0] = outIndexCount;
    for (int32_t s = 0; s < nSteps; ++s) {
        const float treadTopY = baseY + static_cast<float>(s + 1) * stepRise;
        const float cz = -rl * 0.5f + (static_cast<float>(s) + 0.5f) * stepRun;
        // Solid riser beneath tread
        appendBox(fw - 0.04f, stepRise, 0.035f, 0.0f, treadTopY - stepRise * 0.5f, cz - stepRun * 0.45f, 0.0f, 2.0f, 1, baseY, 0.4f, 0.16f, 0xc9bfb0);
        // Bullnose teak tread
        appendBox(fw, 0.048f, stepRun + 0.03f, 0.0f, treadTopY - 0.024f, cz, 0.0f, 2.0f, 0, 0, 0, 0, 0xdec09a);
    }
    if (isLShaped) {
        // Intermediate / Upper landing apron
        appendBox(fw * 1.15f, 0.14f, fw, 0.0f, baseY + rh - 0.07f, rl * 0.5f + fw * 0.5f, 0.0f, 2.0f, 0, 0, 0, 0, 0xf2efe8);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 2: Dual steel stringer beams sloped smoothly along flight pitch
    rangeStart[2] = outIndexCount;
    const float diagLen = hypot2f(rl, rh);
    const float slopeAngle = -atan2f_det(rh, rl);
    for (int side = -1; side <= 1; side += 2) {
        appendBox(0.06f, 0.22f, diagLen, static_cast<float>(side) * (fw * 0.5f - 0.03f), baseY + rh * 0.5f - 0.08f, 0.0f, slopeAngle, 2.0f, 0, 0, 0, 0, 0x1f2937);
    }
    rangeCount[2] = outIndexCount - rangeStart[2];

    // Range 3: Baluster posts + sloped wooden handrail (0.92m above pitch line)
    rangeStart[3] = outIndexCount;
    const float railH = 0.92f;
    const int32_t postCount = maxi(3, nSteps / 2);
    for (int side = -1; side <= 1; side += 2) {
        const float px = static_cast<float>(side) * (fw * 0.5f - 0.04f);
        appendBox(0.05f, 0.05f, diagLen, px, baseY + rh * 0.5f + railH, 0.0f, slopeAngle, 2.0f, 0, 0, 0, 0, 0xa57e57);
        for (int32_t p = 0; p < postCount; ++p) {
            const float t = (postCount > 1) ? (static_cast<float>(p) / static_cast<float>(postCount - 1)) : 0.5f;
            const float pz = -rl * 0.45f + t * (rl * 0.90f);
            const float py = baseY + t * rh;
            appendBox(0.032f, railH, 0.032f, px, py + railH * 0.5f, pz, 0.0f, 2.0f, 0, 0, 0, 0, 0x1f2937);
        }
    }
    rangeCount[3] = outIndexCount - rangeStart[3];
    return outIndexCount;
}

int32_t InteriorGeometryKernel::buildJapandiSlatDivider(
    float width, float height, float baseY,
    int32_t slatCount, float slatW, float slatD
) noexcept {
    reset();
    const int32_t count = maxi(3, mini(64, slatCount));
    const float w = maxf(0.4f, width);
    const float h = maxf(1.0f, height);
    const float sw = maxf(0.02f, slatW);
    const float sd = maxf(0.04f, slatD);

    rangeStart[3] = outIndexCount;
    // Top & bottom mortise horizontal rails
    appendBox(w, 0.055f, sd + 0.01f, 0.0f, baseY + 0.0275f, 0.0f, 0.0f, 2.0f, 1, baseY, 0.2f, 0.16f, 0xa57e57);
    appendBox(w, 0.055f, sd + 0.01f, 0.0f, baseY + h - 0.0275f, 0.0f, 0.0f, 2.0f, 0, 0, 0, 0, 0xa57e57);

    const float spanX = maxf(0.1f, w - sw);
    for (int32_t i = 0; i < count; ++i) {
        const float px = -spanX * 0.5f + (static_cast<float>(i) / static_cast<float>(count - 1)) * spanX;
        appendBox(sw, h - 0.06f, sd, px, baseY + h * 0.5f, 0.0f, 0.0f, 2.0f, 1, baseY, 0.25f, 0.15f, 0xdec09a);
    }
    rangeCount[3] = outIndexCount - rangeStart[3];
    return outIndexCount;
}

} // namespace arscity::buildings
