#include "core/buildings/RoofSuperstructureKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void RoofSuperstructureKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    outPeakY = 0.0f;
    triCount = 0;
    for (int32_t r = 0; r < ROOFSUPER_SUB_RANGES; ++r) {
        rangeStart[r] = 0;
        rangeCount[r] = 0;
    }
}

void RoofSuperstructureKernel::pushTriRaw(
    float ax, float ay, float az,
    float bx, float by, float bz,
    float cx, float cy, float cz,
    uint8_t range, uint32_t rgbHex, float aoFactor, float uScale
) noexcept {
    if (triCount >= MAX_ROOF_TRIS) return;
    RoofTri& t = tris[triCount++];
    t.ax = ax; t.ay = ay; t.az = az;
    t.bx = bx; t.by = by; t.bz = bz;
    t.cx = cx; t.cy = cy; t.cz = cz;
    t.range = range;
    t.rgbHex = rgbHex;
    t.aoFactor = clampf(aoFactor, 0.65f, 1.0f);
    t.uScale = maxf(0.1f, uScale);
}

void RoofSuperstructureKernel::queueQuad(
    float ax, float ay, float az,
    float bx, float by, float bz,
    float cx, float cy, float cz,
    float dx, float dy, float dz,
    uint8_t range, uint32_t rgbHex, float aoFactor, float uScale
) noexcept {
    pushTriRaw(ax, ay, az, bx, by, bz, cx, cy, cz, range, rgbHex, aoFactor, uScale);
    pushTriRaw(ax, ay, az, cx, cy, cz, dx, dy, dz, range, rgbHex, aoFactor, uScale);
}

void RoofSuperstructureKernel::queueBox(
    float w, float h, float d,
    float ox, float oy, float oz,
    uint8_t range, uint32_t rgbHex, float aoFactor
) noexcept {
    const float x0 = ox - w * 0.5f, x1 = ox + w * 0.5f;
    const float y0 = oy - h * 0.5f, y1 = oy + h * 0.5f;
    const float z0 = oz - d * 0.5f, z1 = oz + d * 0.5f;

    queueQuad(x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1, range, rgbHex, aoFactor); // +Z
    queueQuad(x1, y0, z0, x0, y0, z0, x0, y1, z0, x1, y1, z0, range, rgbHex, aoFactor); // -Z
    queueQuad(x1, y0, z1, x1, y0, z0, x1, y1, z0, x1, y1, z1, range, rgbHex, aoFactor); // +X
    queueQuad(x0, y0, z0, x0, y0, z1, x0, y1, z1, x0, y1, z0, range, rgbHex, aoFactor); // -X
    queueQuad(x0, y1, z1, x1, y1, z1, x1, y1, z0, x0, y1, z0, range, rgbHex, 1.0f);     // +Y
    queueQuad(x0, y0, z0, x1, y0, z0, x1, y0, z1, x0, y0, z1, range, rgbHex, aoFactor * 0.88f); // -Y soffit
}

void RoofSuperstructureKernel::queueFrustumSlope(
    float bw, float bd, float tw, float td,
    float y0, float h,
    uint8_t tileRange, uint32_t tileHex,
    uint8_t trimRange, uint32_t trimHex,
    bool addUndersideAO
) noexcept {
    const float bx = bw * 0.5f, bz = bd * 0.5f;
    const float tx = tw * 0.5f, tz = td * 0.5f;
    const float y1 = y0 + h;
    const float soffitAO = addUndersideAO ? 0.79f : 0.92f;

    // 4 outer sloped tile faces (CCW outward winding)
    queueQuad(-bx, y0,  bz,  bx, y0,  bz,  tx, y1,  tz, -tx, y1,  tz, tileRange, tileHex, 1.0f);
    queueQuad( bx, y0,  bz,  bx, y0, -bz,  tx, y1, -tz,  tx, y1,  tz, tileRange, tileHex, 1.0f);
    queueQuad( bx, y0, -bz, -bx, y0, -bz, -tx, y1, -tz,  tx, y1, -tz, tileRange, tileHex, 1.0f);
    queueQuad(-bx, y0, -bz, -bx, y0,  bz, -tx, y1,  tz, -tx, y1, -tz, tileRange, tileHex, 1.0f);

    // Underside overhang soffit AO faces (darkened to 0.79 so eave shadow grounds the roof cleanly)
    queueQuad(-bx, y0,  bz, -tx, y1,  tz,  tx, y1,  tz,  bx, y0,  bz, trimRange, trimHex, soffitAO);
    queueQuad( bx, y0,  bz,  tx, y1,  tz,  tx, y1, -tz,  bx, y0, -bz, trimRange, trimHex, soffitAO);
    queueQuad( bx, y0, -bz,  tx, y1, -tz, -tx, y1, -tz, -bx, y0, -bz, trimRange, trimHex, soffitAO);
    queueQuad(-bx, y0, -bz, -tx, y1, -tz, -tx, y1,  tz, -bx, y0,  bz, trimRange, trimHex, soffitAO);

    // Top ridge cap
    if (tw > 0.15f && td > 0.15f) {
        queueBox(tw + 0.14f, 0.14f, td + 0.14f, 0.0f, y1 + 0.07f, 0.0f, 1, 0x7C2D12u, 0.96f);
    }
    // Eaves fascia rim trim
    queueBox(bw + 0.12f, 0.14f, 0.10f, 0.0f, y0 - 0.04f,  bz, trimRange, trimHex, 0.88f);
    queueBox(bw + 0.12f, 0.14f, 0.10f, 0.0f, y0 - 0.04f, -bz, trimRange, trimHex, 0.88f);
    queueBox(0.10f, 0.14f, bd + 0.12f,  bx, y0 - 0.04f, 0.0f, trimRange, trimHex, 0.88f);
    queueBox(0.10f, 0.14f, bd + 0.12f, -bx, y0 - 0.04f, 0.0f, trimRange, trimHex, 0.88f);
}

void RoofSuperstructureKernel::buildJoglo(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    // Penanggap lower gentle skirt
    const float lowerH = ridgeH * 0.42f;
    const float upperH = ridgeH * 0.68f;
    queueFrustumSlope(w + ov * 2.2f, d + ov * 2.2f, w * 0.52f, d * 0.52f, baseY, lowerH, 0, 0x9A3412u, 2, 0x5C3A21u, true);
    // Brunjung steep iconic central pyramid
    queueFrustumSlope(w * 0.54f, d * 0.54f, 0.48f, 0.48f, baseY + lowerH - 0.08f, upperH, 0, 0x7C2D12u, 2, 0x451A03u, true);
    // Carved ridge crown (Mahkota Mustaka)
    const float peakY = baseY + lowerH + upperH - 0.08f;
    queueBox(0.56f, 0.48f, 0.56f, 0.0f, peakY + 0.24f, 0.0f, 1, 0xB45309u, 0.96f);
    outPeakY = peakY + 0.48f;
}

void RoofSuperstructureKernel::buildLimasan(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    const float ew = w + ov * 2.0f;
    const float ed = d + ov * 2.0f;
    const float ridgeLen = maxf(0.45f, ew - ed * 0.55f);
    queueFrustumSlope(ew, ed, ridgeLen, 0.22f, baseY, ridgeH, 0, 0x9A3412u, 2, 0x5C3A21u, true);
    queueBox(ridgeLen + 0.25f, 0.16f, 0.28f, 0.0f, baseY + ridgeH + 0.05f, 0.0f, 1, 0x7C2D12u, 0.98f);
    outPeakY = baseY + ridgeH + 0.14f;
}

void RoofSuperstructureKernel::buildPelanaGable(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    const float hx = (w + ov * 2.0f) * 0.5f;
    const float hz = (d + ov * 2.0f) * 0.5f;
    const float y0 = baseY;
    const float y1 = baseY + ridgeH;

    // Two pitched gable roof planes
    queueQuad(-hx, y0, hz,  hx, y0, hz,  hx, y1, 0.0f, -hx, y1, 0.0f, 0, 0x9A3412u, 1.0f);
    queueQuad( hx, y0,-hz, -hx, y0,-hz, -hx, y1, 0.0f,  hx, y1, 0.0f, 0, 0x9A3412u, 1.0f);
    // Soffit underside planes darkened to 0.78 Contact AO
    queueQuad(-hx, y0, hz, -hx, y1, 0.0f,  hx, y1, 0.0f,  hx, y0, hz, 2, 0x5C3A21u, 0.78f);
    queueQuad( hx, y0,-hz,  hx, y1, 0.0f, -hx, y1, 0.0f, -hx, y0,-hz, 2, 0x5C3A21u, 0.78f);

    // Gable wall triangles + timber louvre vents (Range 3)
    const float gx = w * 0.495f;
    const float gz = d * 0.495f;
    pushTriRaw( gx, y0, -gz,  gx, y0,  gz,  gx, y1 - 0.04f, 0.0f, 3, 0xF1F5F9u, 0.95f, 1.6f);
    pushTriRaw(-gx, y0,  gz, -gx, y0, -gz, -gx, y1 - 0.04f, 0.0f, 3, 0xF1F5F9u, 0.95f, 1.6f);
    queueBox(0.18f, ridgeH * 0.35f, minf(1.4f, d * 0.25f),  gx + 0.04f, y0 + ridgeH * 0.42f, 0.0f, 3, 0x78350Fu, 0.90f);
    queueBox(0.18f, ridgeH * 0.35f, minf(1.4f, d * 0.25f), -gx - 0.04f, y0 + ridgeH * 0.42f, 0.0f, 3, 0x78350Fu, 0.90f);

    // Ridge beam cap
    queueBox(hx * 2.04f, 0.16f, 0.28f, 0.0f, y1 + 0.06f, 0.0f, 1, 0x7C2D12u, 0.98f);
    outPeakY = y1 + 0.14f;
}

void RoofSuperstructureKernel::buildMinangGonjong(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    const int32_t segsX = 12;
    const float hw = (w + ov * 2.2f) * 0.5f;
    const float hd = (d + ov * 2.0f) * 0.5f;
    float maxY = baseY + ridgeH;

    for (int32_t i = 0; i < segsX; ++i) {
        const float u0 = (static_cast<float>(i) / static_cast<float>(segsX)) * 2.0f - 1.0f;
        const float u1 = (static_cast<float>(i + 1) / static_cast<float>(segsX)) * 2.0f - 1.0f;
        const float x0 = u0 * hw, x1 = u1 * hw;
        // Classic upward curved saddle horns (Gonjong) peaking cleanly at both ends
        const float ry0 = baseY + ridgeH * (0.72f + 0.65f * u0 * u0);
        const float ry1 = baseY + ridgeH * (0.72f + 0.65f * u1 * u1);
        const float ez0 = hd * (1.0f + 0.18f * u0 * u0);
        const float ez1 = hd * (1.0f + 0.18f * u1 * u1);
        const float ey = baseY;
        maxY = maxf(maxY, maxf(ry0, ry1));

        queueQuad(x0, ey,  ez0, x1, ey,  ez1, x1, ry1, 0.0f, x0, ry0, 0.0f, 0, 0x1E293Bu, 1.0f);
        queueQuad(x1, ey, -ez1, x0, ey, -ez0, x0, ry0, 0.0f, x1, ry1, 0.0f, 0, 0x1E293Bu, 1.0f);
        // Underside AO soffits
        queueQuad(x0, ey,  ez0, x0, ry0, 0.0f, x1, ry1, 0.0f, x1, ey,  ez1, 2, 0x78350Fu, 0.78f);
        queueQuad(x1, ey, -ez1, x1, ry1, 0.0f, x0, ry0, 0.0f, x0, ey, -ez0, 2, 0x78350Fu, 0.78f);
    }
    outPeakY = maxY;
}

void RoofSuperstructureKernel::buildFlatParapet(float w, float d, float baseY, float ov) noexcept {
    const float sw = w + ov * 0.4f;
    const float sd = d + ov * 0.4f;
    queueBox(sw, 0.24f, sd, 0.0f, baseY + 0.12f, 0.0f, 0, 0x94A3B8u, 0.80f);
    const float pH = 0.62f;
    const float pT = 0.22f;
    queueBox(sw, pH, pT, 0.0f, baseY + 0.24f + pH * 0.5f,  sd * 0.5f - pT * 0.5f, 1, 0xCBD5E1u, 0.94f);
    queueBox(sw, pH, pT, 0.0f, baseY + 0.24f + pH * 0.5f, -sd * 0.5f + pT * 0.5f, 1, 0xCBD5E1u, 0.94f);
    queueBox(pT, pH, sd - pT * 2.0f,  sw * 0.5f - pT * 0.5f, baseY + 0.24f + pH * 0.5f, 0.0f, 1, 0xCBD5E1u, 0.94f);
    queueBox(pT, pH, sd - pT * 2.0f, -sw * 0.5f + pT * 0.5f, baseY + 0.24f + pH * 0.5f, 0.0f, 1, 0xCBD5E1u, 0.94f);
    // Soffit drip trim under edge
    queueBox(sw + 0.18f, 0.10f, sd + 0.18f, 0.0f, baseY - 0.03f, 0.0f, 2, 0x475569u, 0.78f);
    outPeakY = baseY + 0.24f + pH;
}

void RoofSuperstructureKernel::buildSawtooth(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    const int32_t bays = 3;
    const float bayD = d / static_cast<float>(bays);
    const float hx = (w + ov * 1.4f) * 0.5f;
    const float bayH = maxf(1.2f, ridgeH * 0.85f);
    for (int32_t b = 0; b < bays; ++b) {
        const float z0 = -d * 0.5f + static_cast<float>(b) * bayD;
        const float z1 = z0 + bayD;
        // Metal insulated roof slope
        queueQuad(-hx, baseY, z0,  hx, baseY, z0,  hx, baseY + bayH, z1 - 0.15f, -hx, baseY + bayH, z1 - 0.15f, 0, 0x64748Bu, 0.96f);
        queueQuad(-hx, baseY, z0, -hx, baseY + bayH, z1 - 0.15f, hx, baseY + bayH, z1 - 0.15f, hx, baseY, z0, 2, 0x334155u, 0.80f);
        // Vertical north-light skylight window strip (Range 3)
        queueQuad(-hx, baseY, z1,  hx, baseY, z1,  hx, baseY + bayH, z1 - 0.15f, -hx, baseY + bayH, z1 - 0.15f, 3, 0x7DD3FCu, 0.98f);
        // Gutter trim
        queueBox(hx * 2.0f, 0.14f, 0.18f, 0.0f, baseY + 0.07f, z0, 1, 0x334155u, 0.90f);
    }
    outPeakY = baseY + bayH;
}

void RoofSuperstructureKernel::buildBarrelVault(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    const int32_t segs = 12;
    const float hw = (w + ov * 1.6f) * 0.5f;
    const float hz = (d + ov * 1.6f) * 0.5f;
    for (int32_t i = 0; i < segs; ++i) {
        const float t0 = static_cast<float>(i) / static_cast<float>(segs);
        const float t1 = static_cast<float>(i + 1) / static_cast<float>(segs);
        const float z0 = lerpf(-hz, hz, t0), z1 = lerpf(-hz, hz, t1);
        const float y0 = baseY + sinf_det(t0 * PI) * ridgeH;
        const float y1 = baseY + sinf_det(t1 * PI) * ridgeH;
        queueQuad(-hw, y0, z0,  hw, y0, z0,  hw, y1, z1, -hw, y1, z1, 0, 0x94A3B8u, 0.98f);
        queueQuad(-hw, y0, z0, -hw, y1, z1,  hw, y1, z1,  hw, y0, z0, 2, 0x475569u, 0.80f);
    }
    queueBox(hw * 2.0f, 0.16f, 0.18f, 0.0f, baseY - 0.04f,  hz, 1, 0x334155u, 0.86f);
    queueBox(hw * 2.0f, 0.16f, 0.18f, 0.0f, baseY - 0.04f, -hz, 1, 0x334155u, 0.86f);
    outPeakY = baseY + ridgeH;
}

void RoofSuperstructureKernel::buildMosqueDome(float w, float d, float baseY, float ov, float ridgeH) noexcept {
    const float baseSpan = minf(w, d);
    // Perimeter flat deck & overhang soffit
    buildFlatParapet(w, d, baseY, ov);
    // Octagonal masonry drum at center
    const float drumR = baseSpan * 0.34f;
    const float drumH = 1.15f;
    const int32_t segs = 12;
    const float drumBaseY = baseY + 0.24f;
    const float domeBaseY = drumBaseY + drumH;
    const float domeH = maxf(2.0f, ridgeH * 1.15f);

    for (int32_t i = 0; i < segs; ++i) {
        const float a0 = (static_cast<float>(i) / static_cast<float>(segs)) * TWO_PI;
        const float a1 = (static_cast<float>(i + 1) / static_cast<float>(segs)) * TWO_PI;
        const float c0 = cosf_det(a0), s0 = sinf_det(a0);
        const float c1 = cosf_det(a1), s1 = sinf_det(a1);
        // Drum ring (Range 3 masonry)
        queueQuad(drumR * c0, drumBaseY, drumR * s0, drumR * c1, drumBaseY, drumR * s1,
                  drumR * c1, domeBaseY, drumR * s1, drumR * c0, domeBaseY, drumR * s0, 3, 0xF8FAFCu, 0.92f);

        // Onion / ribbed spherical dome rings (4 vertical bands)
        const int32_t bands = 4;
        for (int32_t b = 0; b < bands; ++b) {
            const float f0 = static_cast<float>(b) / static_cast<float>(bands);
            const float f1 = static_cast<float>(b + 1) / static_cast<float>(bands);
            const float r0 = drumR * cosf_det(f0 * HALF_PI) * (1.0f + 0.12f * sinf_det(f0 * PI));
            const float r1 = maxf(0.06f, drumR * cosf_det(f1 * HALF_PI) * (1.0f + 0.12f * sinf_det(f1 * PI)));
            const float yy0 = domeBaseY + sinf_det(f0 * HALF_PI) * domeH;
            const float yy1 = domeBaseY + sinf_det(f1 * HALF_PI) * domeH;
            queueQuad(r0 * c0, yy0, r0 * s0, r0 * c1, yy0, r0 * s1,
                      r1 * c1, yy1, r1 * s1, r1 * c0, yy1, r1 * s0, 0, 0x166534u, 1.0f);
        }
    }
    // Finial mast crown
    const float finialY = domeBaseY + domeH;
    queueBox(0.16f, 1.15f, 0.16f, 0.0f, finialY + 0.55f, 0.0f, 1, 0xB45309u, 1.0f);
    outPeakY = finialY + 1.15f;
}

int32_t RoofSuperstructureKernel::buildRoofSuperstructure(
    int32_t roofStyleCode,
    float width,
    float depth,
    float baseY,
    float overhang,
    float pitchDeg,
    float ridgeHeight
) noexcept {
    reset();
    const float w = maxf(3.0f, width);
    const float d = maxf(3.0f, depth);
    const float ov = clampf(overhang, 0.0f, 2.5f);
    const float clampedPitch = clampf(pitchDeg, 8.0f, 55.0f) * (PI / 180.0f);
    const float fallbackH = maxf(1.0f, (minf(w, d) * 0.5f + ov) * (sinf_det(clampedPitch) / maxf(0.2f, cosf_det(clampedPitch))));
    const float rH = (ridgeHeight > 0.1f) ? ridgeHeight : fallbackH;

    if (roofStyleCode == ROOFSTYLE_JOGLO_TAJUG) buildJoglo(w, d, baseY, ov, rH);
    else if (roofStyleCode == ROOFSTYLE_LIMASAN) buildLimasan(w, d, baseY, ov, rH);
    else if (roofStyleCode == ROOFSTYLE_PELANA_GABLE) buildPelanaGable(w, d, baseY, ov, rH);
    else if (roofStyleCode == ROOFSTYLE_MINANG_GONJONG) buildMinangGonjong(w, d, baseY, ov, rH);
    else if (roofStyleCode == ROOFSTYLE_FLAT_PARAPET) buildFlatParapet(w, d, baseY, ov);
    else if (roofStyleCode == ROOFSTYLE_SAWTOOTH_INDUST) buildSawtooth(w, d, baseY, ov, rH);
    else if (roofStyleCode == ROOFSTYLE_BARREL_VAULT) buildBarrelVault(w, d, baseY, ov, rH);
    else buildMosqueDome(w, d, baseY, ov, rH);

    // Emit buffered triangles grouped strictly by material range 0..3 with computed normals & UVs
    for (int32_t r = 0; r < ROOFSUPER_SUB_RANGES; ++r) {
        rangeStart[r] = outIndexCount;
        for (int32_t i = 0; i < triCount; ++i) {
            const RoofTri& t = tris[i];
            if (t.range != r) continue;
            if (outVertCount + 3 > MAX_ROOFSUPER_VERTS || outIndexCount + 3 > MAX_ROOFSUPER_INDICES) break;

            const float ux = t.bx - t.ax, uy = t.by - t.ay, uz = t.bz - t.az;
            const float vx = t.cx - t.ax, vy = t.cy - t.ay, vz = t.cz - t.az;
            float nx = uy * vz - uz * vy;
            float ny = uz * vx - ux * vz;
            float nz = ux * vy - uy * vx;
            const float nl = sqrtf_fast(nx * nx + ny * ny + nz * nz);
            if (nl > 1e-6f) { nx /= nl; ny /= nl; nz /= nl; }
            else { nx = 0.0f; ny = 1.0f; nz = 0.0f; }

            const float cr = (static_cast<float>((t.rgbHex >> 16) & 0xFFu) / 255.0f) * t.aoFactor;
            const float cg = (static_cast<float>((t.rgbHex >> 8) & 0xFFu) / 255.0f) * t.aoFactor;
            const float cb = (static_cast<float>(t.rgbHex & 0xFFu) / 255.0f) * t.aoFactor;

            const float px[3] = {t.ax, t.bx, t.cx};
            const float py[3] = {t.ay, t.by, t.cy};
            const float pz[3] = {t.az, t.bz, t.cz};
            for (int c = 0; c < 3; ++c) {
                const uint32_t vi = static_cast<uint32_t>(outVertCount++);
                positions[vi * 3 + 0] = px[c];
                positions[vi * 3 + 1] = py[c];
                positions[vi * 3 + 2] = pz[c];
                normals[vi * 3 + 0] = nx;
                normals[vi * 3 + 1] = ny;
                normals[vi * 3 + 2] = nz;
                // Clean planar world-scale UVs avoiding vertical seam collapse
                const float uCoord = (absf(ny) > 0.45f) ? px[c] : (px[c] + pz[c]);
                const float vCoord = (absf(ny) > 0.45f) ? pz[c] : py[c];
                uvs[vi * 2 + 0] = uCoord / t.uScale;
                uvs[vi * 2 + 1] = vCoord / t.uScale;
                colors[vi * 3 + 0] = cr;
                colors[vi * 3 + 1] = cg;
                colors[vi * 3 + 2] = cb;
                indices[outIndexCount++] = vi;
            }
        }
        rangeCount[r] = outIndexCount - rangeStart[r];
    }

    return outIndexCount;
}

} // namespace arscity::buildings
