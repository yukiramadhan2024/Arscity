#include "core/buildings/CustomCadGeometryKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void CustomCadGeometryKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int i = 0; i < CAD_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t CustomCadGeometryKernel::pushVertex(
    float px, float py, float pz, float nx, float ny, float nz,
    float u, float v, float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_CAD_VERTS) return MAX_CAD_VERTS - 1;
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

void CustomCadGeometryKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_CAD_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void CustomCadGeometryKernel::appendBox(
    float w, float h, float d, float cx, float cy, float cz,
    float ry, float uvScale, int32_t applyAO, float aoMinY, float aoFadeH, float aoDark, uint32_t hex
) noexcept {
    const float cr = static_cast<float>((hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hex & 0xFF) / 255.0f;
    const float hx = w * 0.5f, hy = h * 0.5f, hz = d * 0.5f;
    const float cyr = cosf_det(ry), syr = sinf_det(ry);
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
        if (outVertCount + 4 > MAX_CAD_VERTS || outIndexCount + 6 > MAX_CAD_INDICES) return;
        const float tnx = faces[f].n[0] * cyr + faces[f].n[2] * syr;
        const float tny = faces[f].n[1];
        const float tnz = -faces[f].n[0] * syr + faces[f].n[2] * cyr;
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            const float lx = faces[f].p[k][0], ly = faces[f].p[k][1], lz = faces[f].p[k][2];
            const float wx = cx + lx * cyr + lz * syr;
            const float wy = cy + ly;
            const float wz = cz - lx * syr + lz * cyr;
            float u = wx * invUv, v = wy * invUv;
            if (faces[f].axis == 1) { u = wx * invUv; v = wz * invUv; }
            else if (faces[f].axis == 0) { u = wz * invUv; v = wy * invUv; }

            float shade = 1.0f;
            if (applyAO && aoFadeH > 1e-4f) {
                shade = lerpf(1.0f - aoDark, 1.0f, clampf((wy - aoMinY) / aoFadeH, 0.0f, 1.0f));
            }
            pushVertex(wx, wy, wz, tnx, tny, tnz, u, v, cr * shade, cg * shade, cb * shade);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void CustomCadGeometryKernel::appendFrustum(float bw, float bl, float tw, float tl, float cx, float y0, float cz, float h, uint32_t hex) noexcept {
    const float cr = static_cast<float>((hex >> 16) & 0xFF) / 255.0f;
    const float cg = static_cast<float>((hex >> 8) & 0xFF) / 255.0f;
    const float cb = static_cast<float>(hex & 0xFF) / 255.0f;
    const float bx = bw * 0.5f, bz = bl * 0.5f, tx = tw * 0.5f, tz = tl * 0.5f;
    const float y1 = y0 + h;

    auto emitQuad = [&](float p0x, float p0y, float p0z,
                        float p1x, float p1y, float p1z,
                        float p2x, float p2y, float p2z,
                        float p3x, float p3y, float p3z, float darkB) noexcept {
        if (outVertCount + 4 > MAX_CAD_VERTS || outIndexCount + 6 > MAX_CAD_INDICES) return;
        const float ux = p1x - p0x, uy = p1y - p0y, uz = p1z - p0z;
        const float vx = p2x - p0x, vy = p2y - p0y, vz = p2z - p0z;
        float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const float nl = sqrtf_fast(nx * nx + ny * ny + nz * nz);
        if (nl > 1e-5f) { nx /= nl; ny /= nl; nz /= nl; } else ny = 1.0f;
        const float pts[4][3] = {{p0x, p0y, p0z}, {p1x, p1y, p1z}, {p2x, p2y, p2z}, {p3x, p3y, p3z}};
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            const float sh = (k < 2) ? darkB : 1.0f;
            pushVertex(cx + pts[k][0], pts[k][1], cz + pts[k][2], nx, ny, nz, pts[k][0] * 0.5f, pts[k][2] * 0.5f, cr * sh, cg * sh, cb * sh);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    };

    emitQuad(-bx, y0,  bz,  bx, y0,  bz,  tx, y1,  tz, -tx, y1,  tz, 0.84f);
    emitQuad( bx, y0, -bz, -bx, y0, -bz, -tx, y1, -tz,  tx, y1, -tz, 0.84f);
    emitQuad( bx, y0,  bz,  bx, y0, -bz,  tx, y1, -tz,  tx, y1,  tz, 0.84f);
    emitQuad(-bx, y0, -bz, -bx, y0,  bz, -tx, y1,  tz, -tx, y1, -tz, 0.84f);
    emitQuad(-bx, y0, -bz, bx, y0, -bz, bx, y0, bz, -bx, y0, bz, 0.80f);
}

int32_t CustomCadGeometryKernel::earClipXZ(const float* px, const float* pz, int32_t n, int32_t* outTris, int32_t maxTris) noexcept {
    if (n < 3) return 0;
    int32_t V[MAX_CAD_POLY];
    float area2 = 0.0f;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t j = (i + 1) % n;
        area2 += px[i] * pz[j] - px[j] * pz[i];
    }
    for (int32_t i = 0; i < n; ++i) V[i] = (area2 >= 0.0f) ? i : (n - 1 - i);

    auto triArea = [](float ax, float az, float bx, float bz, float cx, float cz) noexcept {
        return (bx - ax) * (cz - az) - (cx - ax) * (bz - az);
    };
    auto ptInTri = [&](float pX, float pZ, float ax, float az, float bx, float bz, float cx, float cz) noexcept {
        return triArea(ax, az, bx, bz, pX, pZ) >= -1e-5f &&
               triArea(bx, bz, cx, cz, pX, pZ) >= -1e-5f &&
               triArea(cx, cz, ax, az, pX, pZ) >= -1e-5f;
    };

    int32_t nv = n, tCount = 0, guard = n * 4;
    int32_t v = nv - 1;
    while (nv > 2 && guard-- > 0 && tCount < maxTris) {
        int32_t u = v; if (u >= nv) u = 0;
        v = u + 1; if (v >= nv) v = 0;
        int32_t w = v + 1; if (w >= nv) w = 0;

        const float ax = px[V[u]], az = pz[V[u]];
        const float bx = px[V[v]], bz = pz[V[v]];
        const float cx = px[V[w]], cz = pz[V[w]];
        if (triArea(ax, az, bx, bz, cx, cz) <= 1e-5f) continue;

        bool contains = false;
        for (int32_t p = 0; p < nv; ++p) {
            if (p == u || p == v || p == w) continue;
            if (ptInTri(px[V[p]], pz[V[p]], ax, az, bx, bz, cx, cz)) { contains = true; break; }
        }
        if (contains) continue;

        outTris[tCount * 3 + 0] = V[u];
        outTris[tCount * 3 + 1] = V[v];
        outTris[tCount * 3 + 2] = V[w];
        tCount++;
        for (int32_t s = v; s + 1 < nv; ++s) V[s] = V[s + 1];
        nv--;
        guard = nv * 4;
    }
    return tCount;
}

int32_t CustomCadGeometryKernel::buildCustomFloorVolume(
    int32_t polyVerts,
    float baseY,
    float height,
    float wallThick,
    int32_t includeOpenings
) noexcept {
    reset();
    const int32_t n = maxi(3, mini(MAX_CAD_POLY, polyVerts));
    const float h = maxf(2.0f, height);
    const float wt = maxf(0.12f, wallThick);

    int32_t tris[MAX_CAD_POLY * 3];
    const int32_t triCount = earClipXZ(polyX, polyZ, n, tris, MAX_CAD_POLY);

    // Range 0: Exterior perimeter polygon walls with Contact AO along floor base
    rangeStart[0] = outIndexCount;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t ni = (i + 1) % n;
        const float dx = polyX[ni] - polyX[i];
        const float dz = polyZ[ni] - polyZ[i];
        const float edgeLen = hypot2f(dx, dz);
        if (edgeLen < 0.1f) continue;
        const float yaw = -atan2f_det(dz, dx);
        const float mx = (polyX[i] + polyX[ni]) * 0.5f;
        const float mz = (polyZ[i] + polyZ[ni]) * 0.5f;
        appendBox(edgeLen, h, wt, mx, baseY + h * 0.5f, mz, yaw, 3.0f, 1, baseY, 0.35f, 0.18f, 0xf4f1ea);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 2: Floor & Ceiling Ear-Clipped caps + Corner structural columns
    rangeStart[2] = outIndexCount;
    if (triCount > 0) {
        // Compute centroid to pull cap vertices inset slightly so floor caps never protrude past outer walls
        float cx = 0.0f, cz = 0.0f;
        for (int32_t i = 0; i < n; ++i) { cx += polyX[i]; cz += polyZ[i]; }
        cx /= static_cast<float>(n);
        cz /= static_cast<float>(n);

        // Floor slab top at baseY + 0.02m & Roof soffit underside at baseY + h
        for (int cap = 0; cap < 2; ++cap) {
            const float cy = (cap == 0) ? (baseY + 0.02f) : (baseY + h);
            const float ny = (cap == 0) ? 1.0f : -1.0f;
            const uint32_t base = static_cast<uint32_t>(outVertCount);
            for (int32_t i = 0; i < n; ++i) {
                const float ix = lerpf(polyX[i], cx, 0.02f);
                const float iz = lerpf(polyZ[i], cz, 0.02f);
                pushVertex(ix, cy, iz, 0.0f, ny, 0.0f, ix * 0.3f, iz * 0.3f, 0.92f, 0.91f, 0.89f);
            }
            for (int32_t t = 0; t < triCount; ++t) {
                const uint32_t i0 = base + static_cast<uint32_t>(tris[t * 3 + 0]);
                const uint32_t i1 = base + static_cast<uint32_t>(tris[t * 3 + 1]);
                const uint32_t i2 = base + static_cast<uint32_t>(tris[t * 3 + 2]);
                if (cap == 0) pushTri(i0, i2, i1);
                else pushTri(i0, i1, i2);
            }
        }
    }
    for (int32_t i = 0; i < n; ++i) {
        appendBox(wt * 1.45f, h, wt * 1.45f, polyX[i], baseY + h * 0.5f, polyZ[i], 0.0f, 2.0f, 1, baseY, 0.35f, 0.16f, 0x64748b);
    }
    rangeCount[2] = outIndexCount - rangeStart[2];

    // Range 3: Optional exterior recessed window bay glazing on edges >= 2.2m
    rangeStart[3] = outIndexCount;
    if (includeOpenings) {
        for (int32_t i = 0; i < n; ++i) {
            const int32_t ni = (i + 1) % n;
            const float dx = polyX[ni] - polyX[i], dz = polyZ[ni] - polyZ[i];
            const float len = hypot2f(dx, dz);
            if (len < 2.2f) continue;
            const float yaw = -atan2f_det(dz, dx);
            const float nx = dz / len, nz = -dx / len; // outward normal offset >= 0.12m
            const float mx = (polyX[i] + polyX[ni]) * 0.5f + nx * (wt * 0.5f + 0.08f);
            const float mz = (polyZ[i] + polyZ[ni]) * 0.5f + nz * (wt * 0.5f + 0.08f);
            appendBox(minf(len * 0.62f, len - 0.8f), h * 0.52f, 0.03f, mx, baseY + h * 0.54f, mz, yaw, 1.0f, 0, 0, 0, 0, 0x93c5fd);
        }
    }
    rangeCount[3] = outIndexCount - rangeStart[3];
    return outIndexCount;
}

int32_t CustomCadGeometryKernel::buildCompositeWingRoof(
    float mainW, float mainD,
    float wingW, float wingD,
    float wingOffsetX, float wingOffsetZ,
    float baseY, float roofH,
    int32_t isGable
) noexcept {
    reset();
    const float h = maxf(0.8f, roofH);

    // Range 1: Flush multi-wing pitched roofs (zero seam gap)
    rangeStart[1] = outIndexCount;
    const float ridgeW = isGable ? maxf(0.18f, mainW * 0.92f) : 0.25f;
    appendFrustum(mainW + 1.0f, mainD + 1.0f, ridgeW, 0.25f, 0.0f, baseY, 0.0f, h, 0x9a3412);
    if (wingW > 1.0f && wingD > 1.0f) {
        const float wRidgeW = isGable ? maxf(0.18f, wingW * 0.92f) : 0.22f;
        appendFrustum(wingW + 1.0f, wingD + 1.0f, wRidgeW, 0.22f, wingOffsetX, baseY, wingOffsetZ, h * 0.92f, 0x9a3412);
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Adjoining raised timber L-terrace deck beneath open court
    rangeStart[2] = outIndexCount;
    if (wingW > 1.0f && wingD > 1.0f) {
        appendBox(wingW, 0.16f, wingD * 0.85f, wingOffsetX, 0.08f, wingOffsetZ, 0.0f, 2.0f, 1, 0.0f, 0.16f, 0.16f, 0xa57e57);
    }
    rangeCount[2] = outIndexCount - rangeStart[2];
    return outIndexCount;
}

} // namespace arscity::buildings
