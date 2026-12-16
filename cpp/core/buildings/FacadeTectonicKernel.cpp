#include "core/buildings/FacadeTectonicKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void FacadeTectonicKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int32_t i = 0; i < 4; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t FacadeTectonicKernel::pushVertex(
    float x, float y, float z,
    float nx, float ny, float nz,
    float u, float v,
    float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_FACADE_VERTS) return -1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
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

void FacadeTectonicKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_FACADE_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

static inline float evalFacadeAO(float y, float minY, float fadeH, float darkening) noexcept {
    if (fadeH <= 1e-5f || darkening <= 1e-5f) return 1.0f;
    const float t = clampf(maxf(0.0f, y - minY) / fadeH, 0.0f, 1.0f);
    return lerpf(1.0f - darkening, 1.0f, t * t);
}

void FacadeTectonicKernel::pushBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    float uvScale, float aoMinY, float aoFadeH, float aoDarkening
) noexcept {
    const float hw = w * 0.5f, hh = h * 0.5f, hd = d * 0.5f;
    const float sc = maxf(0.1f, uvScale);
    const float x0 = cx - hw, x1 = cx + hw;
    const float y0 = cy - hh, y1 = cy + hh;
    const float z0 = cz - hd, z1 = cz + hd;
    const float ao0 = evalFacadeAO(y0, aoMinY, aoFadeH, aoDarkening);
    const float ao1 = evalFacadeAO(y1, aoMinY, aoFadeH, aoDarkening);

    auto addFace = [&](float ax, float ay, float az, float a0, float u0, float v0,
                       float bx, float by, float bz, float a1, float u1, float v1,
                       float px, float py, float pz, float a2, float u2, float v2,
                       float dx, float dy, float dz, float a3, float u3, float v3,
                       float nx, float ny, float nz) noexcept {
        const int32_t i0 = pushVertex(ax, ay, az, nx, ny, nz, u0, v0, a0, a0, a0);
        const int32_t i1 = pushVertex(bx, by, bz, nx, ny, nz, u1, v1, a1, a1, a1);
        const int32_t i2 = pushVertex(px, py, pz, nx, ny, nz, u2, v2, a2, a2, a2);
        const int32_t i3 = pushVertex(dx, dy, dz, nx, ny, nz, u3, v3, a3, a3, a3);
        if (i0 >= 0 && i1 >= 0 && i2 >= 0 && i3 >= 0) {
            pushTri(static_cast<uint32_t>(i0), static_cast<uint32_t>(i1), static_cast<uint32_t>(i2));
            pushTri(static_cast<uint32_t>(i0), static_cast<uint32_t>(i2), static_cast<uint32_t>(i3));
        }
    };

    addFace(x0, y0, z1, ao0, 0, 0,  x1, y0, z1, ao0, w/sc, 0,  x1, y1, z1, ao1, w/sc, h/sc,  x0, y1, z1, ao1, 0, h/sc,  0, 0, 1);
    addFace(x1, y0, z0, ao0, 0, 0,  x0, y0, z0, ao0, w/sc, 0,  x0, y1, z0, ao1, w/sc, h/sc,  x1, y1, z0, ao1, 0, h/sc,  0, 0, -1);
    addFace(x1, y0, z1, ao0, 0, 0,  x1, y0, z0, ao0, d/sc, 0,  x1, y1, z0, ao1, d/sc, h/sc,  x1, y1, z1, ao1, 0, h/sc,  1, 0, 0);
    addFace(x0, y0, z0, ao0, 0, 0,  x0, y0, z1, ao0, d/sc, 0,  x0, y1, z1, ao1, d/sc, h/sc,  x0, y1, z0, ao1, 0, h/sc, -1, 0, 0);
    addFace(x0, y1, z1, ao1, 0, 0,  x1, y1, z1, ao1, w/sc, 0,  x1, y1, z0, ao1, w/sc, d/sc,  x0, y1, z0, ao1, 0, d/sc,  0, 1, 0);
    addFace(x0, y0, z0, ao0, 0, 0,  x1, y0, z0, ao0, w/sc, 0,  x1, y0, z1, ao0, w/sc, d/sc,  x0, y0, z1, ao0, 0, d/sc,  0, -1, 0);
}

static inline float triArea2D(float ax, float az, float bx, float bz, float cx, float cz) noexcept {
    return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

static inline bool pointInTri2D(float px, float pz, float ax, float az, float bx, float bz, float cx, float cz) noexcept {
    const float c0 = triArea2D(ax, az, bx, bz, px, pz);
    const float c1 = triArea2D(bx, bz, cx, cz, px, pz);
    const float c2 = triArea2D(cx, cz, ax, az, px, pz);
    return (c0 >= -1e-6f && c1 >= -1e-6f && c2 >= -1e-6f);
}

int32_t FacadeTectonicKernel::earClipPolygon(
    const float* px, const float* pz, int32_t n, int32_t* outTris, int32_t maxTris
) noexcept {
    if (n < 3) return 0;
    int32_t V[MAX_POLY_PTS];
    float signedArea = 0.0f;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t j = (i + 1) % n;
        signedArea += px[i] * pz[j] - px[j] * pz[i];
    }
    // Order indices CCW in XZ
    if (signedArea > 0.0f) {
        for (int32_t i = 0; i < n; ++i) V[i] = i;
    } else {
        for (int32_t i = 0; i < n; ++i) V[i] = (n - 1) - i;
    }

    int32_t triCount = 0;
    int32_t nv = n;
    int32_t count = 2 * nv;
    for (int32_t m = 0, v = nv - 1; nv > 2 && triCount < maxTris;) {
        if ((count--) <= 0) break;
        int32_t u = v; if (u >= nv) u = 0;
        v = u + 1; if (v >= nv) v = 0;
        int32_t w = v + 1; if (w >= nv) w = 0;

        const float ax = px[V[u]], az = pz[V[u]];
        const float bx = px[V[v]], bz = pz[V[v]];
        const float cx = px[V[w]], cz = pz[V[w]];

        if (triArea2D(ax, az, bx, bz, cx, cz) > 1e-6f) {
            bool hasInside = false;
            for (int32_t p = 0; p < nv; ++p) {
                if (p == u || p == v || p == w) continue;
                if (pointInTri2D(px[V[p]], pz[V[p]], ax, az, bx, bz, cx, cz)) {
                    hasInside = true;
                    break;
                }
            }
            if (!hasInside) {
                outTris[triCount * 3 + 0] = V[u];
                outTris[triCount * 3 + 1] = V[v];
                outTris[triCount * 3 + 2] = V[w];
                triCount++;
                for (int32_t s = v; s < nv - 1; ++s) V[s] = V[s + 1];
                nv--;
                count = 2 * nv;
                ++m;
            }
        }
    }
    return triCount;
}

int32_t FacadeTectonicKernel::extrudeFootprintPolygon(
    int32_t vertCount,
    float baseY,
    float height,
    float uvScale,
    int32_t applyContactAO,
    float aoDarkening
) noexcept {
    reset();
    const int32_t n = mini(vertCount, MAX_POLY_PTS);
    if (n < 3 || height <= 1e-4f) return 0;

    float signedArea = 0.0f;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t j = (i + 1) % n;
        signedArea += polyX[i] * polyZ[j] - polyX[j] * polyZ[i];
    }
    const bool ccw = signedArea >= 0.0f;
    const float sc = maxf(0.1f, uvScale);
    const float y0 = baseY;
    const float y1 = baseY + height;
    const float aoBot = applyContactAO ? (1.0f - clampf(aoDarkening, 0.0f, 0.28f)) : 1.0f;

    // Range 0: Side walls (outward normals)
    rangeStart[0] = outIndexCount;
    for (int32_t i = 0; i < n; ++i) {
        const int32_t j = (i + 1) % n;
        const float ax = ccw ? polyX[i] : polyX[j];
        const float az = ccw ? polyZ[i] : polyZ[j];
        const float bx = ccw ? polyX[j] : polyX[i];
        const float bz = ccw ? polyZ[j] : polyZ[i];
        const float dx = bx - ax, dz = bz - az;
        const float len = hypot2f(dx, dz);
        if (len < 1e-5f) continue;

        // With y-up and CCW in XZ (+X east, +Z south): edge(ax->bx) outward normal is (-dz, 0, dx) or (dz, 0, -dx)
        // Cross product verification: (bx-ax, 0, bz-az) x (0, 1, 0) = (-dz, 0, dx)
        const float nx = -dz / len;
        const float nz = dx / len;
        const float uW = len / sc;
        const float vH = height / sc;

        const int32_t v0 = pushVertex(ax, y0, az, nx, 0, nz, 0, 0, aoBot, aoBot, aoBot);
        const int32_t v1 = pushVertex(bx, y0, bz, nx, 0, nz, uW, 0, aoBot, aoBot, aoBot);
        const int32_t v2 = pushVertex(bx, y1, bz, nx, 0, nz, uW, vH, 1, 1, 1);
        const int32_t v3 = pushVertex(ax, y1, az, nx, 0, nz, 0, vH, 1, 1, 1);
        if (v0 >= 0 && v1 >= 0 && v2 >= 0 && v3 >= 0) {
            pushTri(static_cast<uint32_t>(v0), static_cast<uint32_t>(v2), static_cast<uint32_t>(v1));
            pushTri(static_cast<uint32_t>(v0), static_cast<uint32_t>(v3), static_cast<uint32_t>(v2));
        }
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Top & Bottom Ear-Clipped Caps
    int32_t capTris[MAX_POLY_PTS * 3];
    const int32_t triCount = earClipPolygon(polyX, polyZ, n, capTris, MAX_POLY_PTS);
    rangeStart[1] = outIndexCount;

    const int32_t topBaseV = outVertCount;
    for (int32_t i = 0; i < n; ++i) {
        pushVertex(polyX[i], y1, polyZ[i], 0, 1, 0, polyX[i] / sc, polyZ[i] / sc, 1, 1, 1);
    }
    for (int32_t t = 0; t < triCount; ++t) {
        const int32_t a = capTris[t * 3 + 0];
        const int32_t b = capTris[t * 3 + 1];
        const int32_t c = capTris[t * 3 + 2];
        // Enforce +Y normal in XZ: (b-a) x (c-a) dot +Y = (zb-za)*(xc-xa) - (xb-xa)*(zc-za) > 0
        const float ny = (polyZ[b] - polyZ[a]) * (polyX[c] - polyX[a]) - (polyX[b] - polyX[a]) * (polyZ[c] - polyZ[a]);
        if (ny >= 0.0f) {
            pushTri(static_cast<uint32_t>(topBaseV + a), static_cast<uint32_t>(topBaseV + b), static_cast<uint32_t>(topBaseV + c));
        } else {
            pushTri(static_cast<uint32_t>(topBaseV + a), static_cast<uint32_t>(topBaseV + c), static_cast<uint32_t>(topBaseV + b));
        }
    }

    const int32_t botBaseV = outVertCount;
    for (int32_t i = 0; i < n; ++i) {
        pushVertex(polyX[i], y0, polyZ[i], 0, -1, 0, polyX[i] / sc, polyZ[i] / sc, aoBot, aoBot, aoBot);
    }
    for (int32_t t = 0; t < triCount; ++t) {
        const int32_t a = capTris[t * 3 + 0];
        const int32_t b = capTris[t * 3 + 1];
        const int32_t c = capTris[t * 3 + 2];
        const float ny = (polyZ[b] - polyZ[a]) * (polyX[c] - polyX[a]) - (polyX[b] - polyX[a]) * (polyZ[c] - polyZ[a]);
        if (ny >= 0.0f) {
            pushTri(static_cast<uint32_t>(botBaseV + a), static_cast<uint32_t>(botBaseV + c), static_cast<uint32_t>(botBaseV + b));
        } else {
            pushTri(static_cast<uint32_t>(botBaseV + a), static_cast<uint32_t>(botBaseV + b), static_cast<uint32_t>(botBaseV + c));
        }
    }
    rangeCount[1] = outIndexCount - rangeStart[1];
    return outIndexCount;
}

int32_t FacadeTectonicKernel::buildFenestrationGrid(
    float wallW,
    float baseY,
    int32_t floorCount,
    float floorH,
    float winW,
    float winH,
    float sillH,
    float baySpacing,
    float wallHalfDepth,
    float recessDepth
) noexcept {
    reset();
    const int32_t floors = maxi(1, mini(40, floorCount));
    const float safeBay = maxf(winW + 0.3f, baySpacing);
    const int32_t bays = maxi(1, mini(32, static_cast<int32_t>(floorf_fast((wallW - 0.6f) / safeBay))));
    const float totalBaySpan = static_cast<float>(bays - 1) * safeBay;
    const float startX = -totalBaySpan * 0.5f;
    const float zFrame = wallHalfDepth + recessDepth * 0.5f;
    const float zGlass = wallHalfDepth + 0.02f;
    const float frameT = 0.055f;

    // Range 0: Frames & Mullions
    rangeStart[0] = outIndexCount;
    for (int32_t fl = 0; fl < floors; ++fl) {
        const float flY = baseY + static_cast<float>(fl) * floorH + sillH;
        for (int32_t b = 0; b < bays; ++b) {
            const float bx = startX + static_cast<float>(b) * safeBay;
            const float cy = flY + winH * 0.5f;
            pushBox(winW, frameT, recessDepth, bx, flY + winH - frameT * 0.5f, zFrame, 2.0f, 0, 0, 0);
            pushBox(winW + 0.08f, frameT + 0.02f, recessDepth + 0.06f, bx, flY + frameT * 0.5f, zFrame + 0.03f, 2.0f, 0, 0, 0);
            pushBox(frameT, winH, recessDepth, bx - winW * 0.5f + frameT * 0.5f, cy, zFrame, 2.0f, 0, 0, 0);
            pushBox(frameT, winH, recessDepth, bx + winW * 0.5f - frameT * 0.5f, cy, zFrame, 2.0f, 0, 0, 0);
            if (winW > 1.3f) {
                pushBox(0.04f, winH - frameT * 2.0f, recessDepth * 0.7f, bx, cy, zFrame, 2.0f, 0, 0, 0);
            }
        }
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Window Glass Panes
    rangeStart[1] = outIndexCount;
    for (int32_t fl = 0; fl < floors; ++fl) {
        const float flY = baseY + static_cast<float>(fl) * floorH + sillH;
        for (int32_t b = 0; b < bays; ++b) {
            const float bx = startX + static_cast<float>(b) * safeBay;
            pushBox(maxf(0.15f, winW - frameT * 2.0f), maxf(0.15f, winH - frameT * 2.0f), 0.02f, bx, flY + winH * 0.5f, zGlass, 1.0f, 0, 0, 0);
        }
    }
    rangeCount[1] = outIndexCount - rangeStart[1];
    return outIndexCount;
}

int32_t FacadeTectonicKernel::buildSecondarySkinLouvers(
    float wallW,
    float baseY,
    float totalH,
    float louverSpacing,
    float bladeW,
    float bladeD,
    float wallOffsetZ
) noexcept {
    reset();
    const float safeStep = maxf(0.15f, louverSpacing);
    const int32_t count = maxi(1, mini(256, static_cast<int32_t>(floorf_fast((wallW - 0.2f) / safeStep)) + 1));
    const float span = static_cast<float>(count - 1) * safeStep;
    const float startX = -span * 0.5f;

    rangeStart[0] = outIndexCount;
    for (int32_t i = 0; i < count; ++i) {
        const float x = startX + static_cast<float>(i) * safeStep;
        pushBox(bladeW, totalH, bladeD, x, baseY + totalH * 0.5f, wallOffsetZ, 2.0f, baseY, 0.35f, 0.14f);
    }
    // Top & bottom horizontal tie rails
    pushBox(wallW, 0.06f, bladeD * 0.8f, 0, baseY + 0.05f, wallOffsetZ, 2.0f, baseY, 0.35f, 0.14f);
    pushBox(wallW, 0.06f, bladeD * 0.8f, 0, baseY + totalH - 0.05f, wallOffsetZ, 2.0f, baseY, 0.35f, 0.0f);
    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

int32_t FacadeTectonicKernel::buildBalconyAndRailing(
    float width,
    float depth,
    float baseY,
    float railH,
    float postSpacing
) noexcept {
    reset();
    // Range 0: Concrete cantilevered slab
    rangeStart[0] = outIndexCount;
    pushBox(width, 0.18f, depth, 0, baseY - 0.09f, depth * 0.5f, 2.5f, baseY - 0.18f, 0.25f, 0.16f);
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Railing posts + top handrail
    rangeStart[1] = outIndexCount;
    const float safeStep = maxf(0.25f, postSpacing);
    const int32_t frontPosts = maxi(2, mini(48, static_cast<int32_t>(floorf_fast(width / safeStep)) + 1));
    const float frontZ = depth - 0.05f;
    for (int32_t i = 0; i < frontPosts; ++i) {
        const float px = -width * 0.5f + 0.05f + (static_cast<float>(i) / static_cast<float>(frontPosts - 1)) * maxf(0.1f, width - 0.1f);
        pushBox(0.045f, railH, 0.045f, px, baseY + railH * 0.5f, frontZ, 1.0f, 0, 0, 0);
    }
    pushBox(width, 0.06f, 0.06f, 0, baseY + railH, frontZ, 1.0f, 0, 0, 0);
    pushBox(0.06f, 0.06f, depth, -width * 0.5f + 0.05f, baseY + railH, depth * 0.5f, 1.0f, 0, 0, 0);
    pushBox(0.06f, 0.06f, depth,  width * 0.5f - 0.05f, baseY + railH, depth * 0.5f, 1.0f, 0, 0, 0);
    rangeCount[1] = outIndexCount - rangeStart[1];
    return outIndexCount;
}

int32_t FacadeTectonicKernel::buildColumnGrid(
    float width,
    float length,
    float baseY,
    float height,
    float colSize,
    int32_t nx,
    int32_t nz
) noexcept {
    reset();
    const int32_t cxN = maxi(2, mini(12, nx));
    const int32_t czN = maxi(2, mini(12, nz));
    const float spanX = maxf(0.5f, width - colSize);
    const float spanZ = maxf(0.5f, length - colSize);

    rangeStart[0] = outIndexCount;
    for (int32_t ix = 0; ix < cxN; ++ix) {
        const float px = -spanX * 0.5f + (static_cast<float>(ix) / static_cast<float>(cxN - 1)) * spanX;
        for (int32_t iz = 0; iz < czN; ++iz) {
            if (ix > 0 && ix < cxN - 1 && iz > 0 && iz < czN - 1) continue; // Perimeter structural columns
            const float pz = -spanZ * 0.5f + (static_cast<float>(iz) / static_cast<float>(czN - 1)) * spanZ;
            pushBox(colSize, height, colSize, px, baseY + height * 0.5f, pz, 2.0f, baseY, 0.35f, 0.18f);
            // Pedestal plinth (umpak)
            pushBox(colSize * 1.45f, 0.22f, colSize * 1.45f, px, baseY + 0.11f, pz, 2.0f, baseY, 0.22f, 0.20f);
        }
    }
    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

} // namespace arscity::buildings
