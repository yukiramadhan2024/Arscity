#include "core/roads/IntersectionGeometryKernel.hpp"

namespace arscity::roads {

using namespace arscity::math;

void IntersectionGeometryKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int32_t i = 0; i < 4; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t IntersectionGeometryKernel::addArm(float dirX, float dirZ, float width, float angle) noexcept {
    if (armCount >= MAX_JUNC_ARMS) return -1;
    const int32_t slot = armCount++;
    arms[slot] = {dirX, dirZ, width, angle};
    return slot;
}

int32_t IntersectionGeometryKernel::pushVertex(
    float x, float y, float z,
    float nx, float ny, float nz,
    float u, float v
) noexcept {
    if (outVertCount >= MAX_JUNC_VERTS) return -1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    return idx;
}

void IntersectionGeometryKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_JUNC_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

void IntersectionGeometryKernel::applyUniformDeckHeight(float asphaltY) noexcept {
    for (int32_t i = 0; i < outVertCount; ++i) {
        positions[i * 3 + 1] = asphaltY;
    }
}

static inline float crossXZ2D(float ax, float az, float bx, float bz, float cx, float cz) noexcept {
    return (bx - ax) * (cz - az) - (bz - az) * (cx - ax);
}

int32_t IntersectionGeometryKernel::earClipXZ(
    const float* px, const float* pz, int32_t n, int32_t* outTris, int32_t maxTris
) noexcept {
    if (n < 3) return 0;
    constexpr int32_t MAX_RING = 256;
    const int32_t safeN = mini(n, MAX_RING);
    int32_t V[MAX_RING];
    float signedArea = 0.0f;
    for (int32_t i = 0; i < safeN; ++i) {
        const int32_t j = (i + 1) % safeN;
        signedArea += px[i] * pz[j] - px[j] * pz[i];
    }
    if (signedArea > 0.0f) {
        for (int32_t i = 0; i < safeN; ++i) V[i] = i;
    } else {
        for (int32_t i = 0; i < safeN; ++i) V[i] = (safeN - 1) - i;
    }

    int32_t triCount = 0;
    int32_t nv = safeN;
    int32_t guard = 2 * nv;
    for (int32_t v = nv - 1; nv > 2 && triCount < maxTris;) {
        if ((guard--) <= 0) break;
        int32_t u = v; if (u >= nv) u = 0;
        v = u + 1; if (v >= nv) v = 0;
        int32_t w = v + 1; if (w >= nv) w = 0;

        const float ax = px[V[u]], az = pz[V[u]];
        const float bx = px[V[v]], bz = pz[V[v]];
        const float cx = px[V[w]], cz = pz[V[w]];

        if (crossXZ2D(ax, az, bx, bz, cx, cz) > 1e-6f) {
            bool inside = false;
            for (int32_t p = 0; p < nv; ++p) {
                if (p == u || p == v || p == w) continue;
                const float qx = px[V[p]], qz = pz[V[p]];
                if (crossXZ2D(ax, az, bx, bz, qx, qz) >= -1e-6f &&
                    crossXZ2D(bx, bz, cx, cz, qx, qz) >= -1e-6f &&
                    crossXZ2D(cx, cz, ax, az, qx, qz) >= -1e-6f) {
                    inside = true;
                    break;
                }
            }
            if (!inside) {
                outTris[triCount * 3 + 0] = V[u];
                outTris[triCount * 3 + 1] = V[v];
                outTris[triCount * 3 + 2] = V[w];
                triCount++;
                for (int32_t s = v; s < nv - 1; ++s) V[s] = V[s + 1];
                nv--;
                guard = 2 * nv;
            }
        }
    }
    return triCount;
}

int32_t IntersectionGeometryKernel::buildJunctionDeck(float cx, float cz, float asphaltY) noexcept {
    reset();
    if (armCount < 2) return 0;

    JunctionArmInput sorted[MAX_JUNC_ARMS];
    const int32_t count = mini(armCount, MAX_JUNC_ARMS);
    for (int32_t i = 0; i < count; ++i) sorted[i] = arms[i];

    // Sort arms CCW by angle
    for (int32_t i = 1; i < count; ++i) {
        const JunctionArmInput key = sorted[i];
        int32_t j = i - 1;
        while (j >= 0 && sorted[j].angle > key.angle) {
            sorted[j + 1] = sorted[j];
            --j;
        }
        sorted[j + 1] = key;
    }

    float maxW = 0.0f;
    for (int32_t i = 0; i < count; ++i) maxW = maxf(maxW, sorted[i].width);
    const float radius = maxW * 0.52f;

    constexpr int32_t MAX_POLY = 256;
    float polyX[MAX_POLY], polyZ[MAX_POLY];
    int32_t polyN = 0;
    auto pushPolyPt = [&](float x, float z) noexcept {
        if (polyN < MAX_POLY) {
            polyX[polyN] = x;
            polyZ[polyN] = z;
            polyN++;
        }
    };

    for (int32_t i = 0; i < count; ++i) {
        const JunctionArmInput& curr = sorted[i];
        const JunctionArmInput& next = sorted[(i + 1) % count];

        const float rLen = maxf(1e-6f, hypot2f(-curr.dirZ, curr.dirX));
        const float rx = -curr.dirZ / rLen, rz = curr.dirX / rLen;
        const float halfW = curr.width * 0.5f;
        const float p1x = cx + curr.dirX * radius + rx * halfW;
        const float p1z = cz + curr.dirZ * radius + rz * halfW;

        const float nlLen = maxf(1e-6f, hypot2f(next.dirZ, -next.dirX));
        const float nlx = next.dirZ / nlLen, nlz = -next.dirX / nlLen;
        const float nextHalfW = next.width * 0.5f;
        const float p2x = cx + next.dirX * radius + nlx * nextHalfW;
        const float p2z = cz + next.dirZ * radius + nlz * nextHalfW;

        float dAngle = next.angle - curr.angle;
        if (dAngle < 0.0f) dAngle += TWO_PI;

        pushPolyPt(p1x, p1z);

        auto crossCenter = [&](float ax, float az, float bx, float bz) noexcept {
            return (az - cz) * (bx - cx) - (ax - cx) * (bz - cz);
        };

        if (dAngle > 0.35f && dAngle < 2.7f) {
            const float chordCross = crossCenter(p1x, p1z, p2x, p2z);
            if (chordCross < -1e-3f) {
                float cornerTx = cx + rx * (halfW * 0.95f) + nlx * (nextHalfW * 0.95f);
                float cornerTz = cz + rz * (halfW * 0.95f) + nlz * (nextHalfW * 0.95f);
                if (crossCenter(p1x, p1z, cornerTx, cornerTz) >= -1e-3f ||
                    crossCenter(cornerTx, cornerTz, p2x, p2z) >= -1e-3f) {
                    cornerTx = cx + ((p1x - cx) + (p2x - cx)) * 0.44f;
                    cornerTz = cz + ((p1z - cz) + (p2z - cz)) * 0.44f;
                }
                auto evalFillet = [&](float tF, float& ox, float& oz) noexcept {
                    const float u = 1.0f - tF;
                    ox = u * u * p1x + 2.0f * u * tF * cornerTx + tF * tF * p2x;
                    oz = u * u * p1z + 2.0f * u * tF * cornerTz + tF * tF * p2z;
                };
                float b1x, b1z, b2x, b2z;
                evalFillet(0.35f, b1x, b1z);
                evalFillet(0.65f, b2x, b2z);
                if (crossCenter(p1x, p1z, b1x, b1z) < -1e-4f &&
                    crossCenter(b1x, b1z, b2x, b2z) < -1e-4f &&
                    crossCenter(b2x, b2z, p2x, p2z) < -1e-4f) {
                    pushPolyPt(b1x, b1z);
                    pushPolyPt(b2x, b2z);
                }
            }
        } else if (dAngle > PI + 0.05f && dAngle < TWO_PI - 0.35f) {
            const float midAngle = curr.angle + dAngle * 0.5f;
            const float bx = cosf_det(midAngle);
            const float bz = sinf_det(midAngle);
            const float halfReflex = (TWO_PI - dAngle) * 0.5f;
            const float outerDist = minf(radius * 1.18f, maxf(halfW, nextHalfW) / maxf(0.45f, sinf_det(halfReflex)));
            const float outerTx = cx + bx * (outerDist * 1.35f);
            const float outerTz = cz + bz * (outerDist * 1.35f);
            const float tArcs[3] = {0.25f, 0.50f, 0.75f};
            for (int32_t k = 0; k < 3; ++k) {
                const float tArc = tArcs[k];
                const float u = 1.0f - tArc;
                pushPolyPt(
                    u * u * p1x + 2.0f * u * tArc * outerTx + tArc * tArc * p2x,
                    u * u * p1z + 2.0f * u * tArc * outerTz + tArc * tArc * p2z
                );
            }
        }

        pushPolyPt(p2x, p2z);
    }

    // Deduplicate sequential vertices
    float ringX[MAX_POLY], ringZ[MAX_POLY];
    int32_t nRing = 0;
    for (int32_t i = 0; i < polyN; ++i) {
        if (nRing == 0) {
            ringX[nRing] = polyX[i];
            ringZ[nRing] = polyZ[i];
            nRing++;
        } else {
            const float dx = polyX[i] - ringX[nRing - 1];
            const float dz = polyZ[i] - ringZ[nRing - 1];
            if (dx * dx + dz * dz > 1e-4f) {
                ringX[nRing] = polyX[i];
                ringZ[nRing] = polyZ[i];
                nRing++;
            }
        }
    }
    if (nRing > 2) {
        const float dx = ringX[0] - ringX[nRing - 1];
        const float dz = ringZ[0] - ringZ[nRing - 1];
        if (dx * dx + dz * dz <= 1e-4f) nRing--;
    }
    if (nRing < 3) return 0;

    // Check star-shapedness around (cx, cz)
    int32_t starSign = 0;
    bool isStarShaped = true;
    for (int32_t k = 0; k < nRing; ++k) {
        const int32_t kn = (k + 1) % nRing;
        const float crossY = (ringZ[k] - cz) * (ringX[kn] - cx) - (ringX[k] - cx) * (ringZ[kn] - cz);
        if (absf(crossY) < 1e-4f) {
            isStarShaped = false;
            break;
        }
        const int32_t sgn = crossY > 0.0f ? 1 : -1;
        if (starSign == 0) starSign = sgn;
        else if (starSign != sgn) {
            isStarShaped = false;
            break;
        }
    }

    rangeStart[0] = 0;
    if (isStarShaped) {
        pushVertex(cx, asphaltY, cz, 0, 1, 0, cx * 0.25f, cz * 0.25f);
        for (int32_t k = 0; k < nRing; ++k) {
            const float mx = lerpf(cx, ringX[k], 0.52f);
            const float mz = lerpf(cz, ringZ[k], 0.52f);
            pushVertex(mx, asphaltY, mz, 0, 1, 0, mx * 0.25f, mz * 0.25f);
        }
        for (int32_t k = 0; k < nRing; ++k) {
            pushVertex(ringX[k], asphaltY, ringZ[k], 0, 1, 0, ringX[k] * 0.25f, ringZ[k] * 0.25f);
        }

        for (int32_t k = 0; k < nRing; ++k) {
            const int32_t nextK = (k + 1) % nRing;
            const uint32_t m0 = static_cast<uint32_t>(1 + k);
            const uint32_t m1 = static_cast<uint32_t>(1 + nextK);
            const uint32_t o0 = static_cast<uint32_t>(1 + nRing + k);
            const uint32_t o1 = static_cast<uint32_t>(1 + nRing + nextK);

            auto pushUpward = [&](uint32_t a, uint32_t b, uint32_t c) noexcept {
                const float x0 = positions[a * 3], z0 = positions[a * 3 + 2];
                const float x1 = positions[b * 3], z1 = positions[b * 3 + 2];
                const float x2 = positions[c * 3], z2 = positions[c * 3 + 2];
                const float ny = (z1 - z0) * (x2 - x0) - (x1 - x0) * (z2 - z0);
                if (ny < 0.0f) pushTri(a, c, b);
                else pushTri(a, b, c);
            };
            pushUpward(0, m0, m1);
            pushUpward(m0, o0, o1);
            pushUpward(m0, o1, m1);
        }
    } else {
        for (int32_t k = 0; k < nRing; ++k) {
            pushVertex(ringX[k], asphaltY, ringZ[k], 0, 1, 0, ringX[k] * 0.25f, ringZ[k] * 0.25f);
        }
        int32_t tris[MAX_POLY * 3];
        const int32_t triCount = earClipXZ(ringX, ringZ, nRing, tris, MAX_POLY);
        for (int32_t t = 0; t < triCount; ++t) {
            const uint32_t a = static_cast<uint32_t>(tris[t * 3 + 0]);
            const uint32_t b = static_cast<uint32_t>(tris[t * 3 + 1]);
            const uint32_t c = static_cast<uint32_t>(tris[t * 3 + 2]);
            const float ny = (ringZ[b] - ringZ[a]) * (ringX[c] - ringX[a]) - (ringX[b] - ringX[a]) * (ringZ[c] - ringZ[a]);
            if (ny < 0.0f) pushTri(a, c, b);
            else pushTri(a, b, c);
        }
    }

    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

int32_t IntersectionGeometryKernel::buildCulDeSacGeometry(
    float cx, float cz, float asphaltY,
    float roadDirX, float roadDirZ,
    float roadWidth, float asphaltRadius, float outerRadius,
    float sidewalkStep, int32_t arcSegs,
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    reset();
    const int32_t segs = maxi(8, mini(48, arcSegs));
    const float dLen = maxf(1e-6f, hypot2f(roadDirX, roadDirZ));
    const float dx = roadDirX / dLen;
    const float dz = roadDirZ / dLen;
    const float halfW = roadWidth * 0.5f;
    const float baseAngle = atan2f_det(dz, dx);
    const float openHalf = asinf_det(clampf(halfW / maxf(0.5f, asphaltRadius), 0.05f, 0.96f));
    const float spanAngle = TWO_PI - openHalf * 2.0f;

    // Range 0: Turnaround asphalt fan around (cx, asphaltY, cz)
    rangeStart[0] = outIndexCount;
    const int32_t hub = pushVertex(cx, asphaltY, cz, 0, 1, 0, cx * 0.25f, cz * 0.25f);
    for (int32_t s = 0; s <= segs; ++s) {
        const float a = baseAngle + openHalf + (static_cast<float>(s) / static_cast<float>(segs)) * spanAngle;
        const float px = cx + cosf_det(a) * asphaltRadius;
        const float pz = cz + sinf_det(a) * asphaltRadius;
        pushVertex(px, asphaltY, pz, 0, 1, 0, px * 0.25f, pz * 0.25f);
    }
    for (int32_t s = 0; s < segs; ++s) {
        const uint32_t v1 = static_cast<uint32_t>(hub + 1 + s);
        const uint32_t v2 = static_cast<uint32_t>(hub + 2 + s);
        pushTri(static_cast<uint32_t>(hub), v2, v1);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Outer sidewalk horseshoe ring
    rangeStart[1] = outIndexCount;
    const int32_t swBase = outVertCount;
    const float swY = asphaltY + sidewalkStep;
    for (int32_t s = 0; s <= segs; ++s) {
        const float a = baseAngle + openHalf + (static_cast<float>(s) / static_cast<float>(segs)) * spanAngle;
        const float ca = cosf_det(a), sa = sinf_det(a);
        const float ix = cx + ca * asphaltRadius, iz = cz + sa * asphaltRadius;
        const float ox = cx + ca * outerRadius, oz = cz + sa * outerRadius;
        pushVertex(ix, swY, iz, 0, 1, 0, ix * 0.25f, iz * 0.25f);
        pushVertex(ox, swY, oz, 0, 1, 0, ox * 0.25f, oz * 0.25f);
    }
    for (int32_t s = 0; s < segs; ++s) {
        const uint32_t i0 = static_cast<uint32_t>(swBase + s * 2);
        const uint32_t o0 = i0 + 1;
        const uint32_t i1 = i0 + 2;
        const uint32_t o1 = i0 + 3;
        pushTri(i0, i1, o0);
        pushTri(o0, i1, o1);
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Inner curb step facing asphalt
    rangeStart[2] = outIndexCount;
    for (int32_t s = 0; s < segs; ++s) {
        const int32_t p0 = swBase + s * 2;
        const int32_t p1 = swBase + (s + 1) * 2;
        const float x0 = positions[p0 * 3], z0 = positions[p0 * 3 + 2];
        const float x1 = positions[p1 * 3], z1 = positions[p1 * 3 + 2];
        const float nx = -(x0 - cx) / maxf(0.1f, asphaltRadius);
        const float nz = -(z0 - cz) / maxf(0.1f, asphaltRadius);
        const int32_t b0 = pushVertex(x0, asphaltY, z0, nx, 0, nz, 0, 0);
        const int32_t t0 = pushVertex(x0, swY, z0, nx, 0, nz, 0, sidewalkStep);
        const int32_t b1 = pushVertex(x1, asphaltY, z1, nx, 0, nz, 1, 0);
        const int32_t t1 = pushVertex(x1, swY, z1, nx, 0, nz, 1, sidewalkStep);
        pushTri(static_cast<uint32_t>(b0), static_cast<uint32_t>(t0), static_cast<uint32_t>(b1));
        pushTri(static_cast<uint32_t>(t0), static_cast<uint32_t>(t1), static_cast<uint32_t>(b1));
    }
    rangeCount[2] = outIndexCount - rangeStart[2];

    // Range 3: Retaining terrain skirt around outer sidewalk
    rangeStart[3] = outIndexCount;
    for (int32_t s = 0; s < segs; ++s) {
        const int32_t p0 = swBase + s * 2 + 1;
        const int32_t p1 = swBase + (s + 1) * 2 + 1;
        const float x0 = positions[p0 * 3], z0 = positions[p0 * 3 + 2];
        const float x1 = positions[p1 * 3], z1 = positions[p1 * 3 + 2];
        const float yTerr0 = terrain && terrain->hasHeightfield ? minf(terrain->getHeightAt(x0, z0), asphaltY) : asphaltY;
        const float yTerr1 = terrain && terrain->hasHeightfield ? minf(terrain->getHeightAt(x1, z1), asphaltY) : asphaltY;
        const float nx = (x0 - cx) / maxf(0.1f, outerRadius);
        const float nz = (z0 - cz) / maxf(0.1f, outerRadius);
        const int32_t top0 = pushVertex(x0, swY - 0.01f, z0, nx, 0, nz, 0, swY);
        const int32_t bot0 = pushVertex(x0, yTerr0 - 1.8f, z0, nx, 0, nz, 0, yTerr0 - 1.8f);
        const int32_t top1 = pushVertex(x1, swY - 0.01f, z1, nx, 0, nz, 1, swY);
        const int32_t bot1 = pushVertex(x1, yTerr1 - 1.8f, z1, nx, 0, nz, 1, yTerr1 - 1.8f);
        pushTri(static_cast<uint32_t>(top0), static_cast<uint32_t>(bot0), static_cast<uint32_t>(top1));
        pushTri(static_cast<uint32_t>(bot0), static_cast<uint32_t>(bot1), static_cast<uint32_t>(top1));
    }
    rangeCount[3] = outIndexCount - rangeStart[3];
    return outIndexCount;
}

int32_t IntersectionGeometryKernel::buildCrosswalkStripes(
    float cx, float cz, float stripeY,
    float radiusOffset, float stripeWidth, float stripeLen
) noexcept {
    reset();
    if (armCount <= 0) return 0;

    rangeStart[0] = 0;
    const float halfLen = maxf(0.5f, stripeLen * 0.5f);
    const float halfBar = maxf(0.1f, stripeWidth * 0.5f);

    for (int32_t i = 0; i < armCount; ++i) {
        const JunctionArmInput& a = arms[i];
        const float latLen = maxf(1e-6f, hypot2f(-a.dirZ, a.dirX));
        const float rx = -a.dirZ / latLen;
        const float rz = a.dirX / latLen;
        const float armDist = a.width * 0.52f + radiusOffset;
        const float barCount = floorf_fast((a.width - 0.8f) / (stripeWidth * 2.0f));
        const int32_t nBars = maxi(2, mini(10, static_cast<int32_t>(barCount)));
        const float step = (a.width - 1.0f) / static_cast<float>(nBars);
        const float startLat = -(a.width - 1.0f) * 0.5f + step * 0.5f;

        for (int32_t b = 0; b < nBars; ++b) {
            const float lat = startLat + static_cast<float>(b) * step;
            const float mx = cx + a.dirX * armDist + rx * lat;
            const float mz = cz + a.dirZ * armDist + rz * lat;
            const int32_t v0 = pushVertex(mx - rx * halfBar - a.dirX * halfLen, stripeY, mz - rz * halfBar - a.dirZ * halfLen, 0, 1, 0, 0, 0);
            const int32_t v1 = pushVertex(mx + rx * halfBar - a.dirX * halfLen, stripeY, mz + rz * halfBar - a.dirZ * halfLen, 0, 1, 0, 1, 0);
            const int32_t v2 = pushVertex(mx + rx * halfBar + a.dirX * halfLen, stripeY, mz + rz * halfBar + a.dirZ * halfLen, 0, 1, 0, 1, 1);
            const int32_t v3 = pushVertex(mx - rx * halfBar + a.dirX * halfLen, stripeY, mz - rz * halfBar + a.dirZ * halfLen, 0, 1, 0, 0, 1);
            pushTri(static_cast<uint32_t>(v0), static_cast<uint32_t>(v2), static_cast<uint32_t>(v1));
            pushTri(static_cast<uint32_t>(v0), static_cast<uint32_t>(v3), static_cast<uint32_t>(v2));
        }
    }
    rangeCount[0] = outIndexCount;
    return outIndexCount;
}

} // namespace arscity::roads
