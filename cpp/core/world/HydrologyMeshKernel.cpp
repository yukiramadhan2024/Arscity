#include "core/world/HydrologyMeshKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void HydrologyMeshKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int i = 0; i < HYDRO_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t HydrologyMeshKernel::addControlPoint(float x, float y, float z, float width) noexcept {
    if (ctrlCount >= MAX_HYDRO_CTRL) return -1;
    const int32_t slot = ctrlCount++;
    ctrlX[slot] = x;
    ctrlY[slot] = y;
    ctrlZ[slot] = z;
    ctrlWidth[slot] = maxf(2.0f, width);
    return slot;
}

int32_t HydrologyMeshKernel::pushVertex(
    float px, float py, float pz,
    float nx, float ny, float nz,
    float u, float v,
    float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_HYDRO_VERTS) return MAX_HYDRO_VERTS - 1;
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

void HydrologyMeshKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_HYDRO_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

int32_t HydrologyMeshKernel::buildRiverRibbon(
    int32_t segs,
    float waterOffsetY,
    float bankDepth,
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    reset();
    if (ctrlCount < 2) return 0;

    const int32_t nSegs = maxi(4, mini(512, segs));
    const int32_t ringVerts = nSegs + 1;

    float samplePosX[513], samplePosY[513], samplePosZ[513], sampleHalfW[513], sampleLen[513];
    float latX[513], latZ[513];

    // Evaluate Catmull-Rom / piecewise spline across control points
    auto evalCatmull = [&](float tGlobal, int32_t comp) noexcept -> float {
        const float scaled = clampf(tGlobal, 0.0f, 1.0f) * static_cast<float>(ctrlCount - 1);
        int32_t i1 = static_cast<int32_t>(floorf_fast(scaled));
        if (i1 >= ctrlCount - 1) i1 = ctrlCount - 2;
        const float t = scaled - static_cast<float>(i1);
        const int32_t i0 = maxi(0, i1 - 1);
        const int32_t i2 = mini(ctrlCount - 1, i1 + 1);
        const int32_t i3 = mini(ctrlCount - 1, i1 + 2);

        const float* arr = (comp == 0) ? ctrlX : (comp == 1 ? ctrlY : (comp == 2 ? ctrlZ : ctrlWidth));
        const float p0 = arr[i0], p1 = arr[i1], p2 = arr[i2], p3 = arr[i3];
        const float t2 = t * t, t3 = t2 * t;
        return 0.5f * ((2.0f * p1) +
                       (-p0 + p2) * t +
                       (2.0f * p0 - 5.0f * p1 + 4.0f * p2 - p3) * t2 +
                       (-p0 + 3.0f * p1 - 3.0f * p2 + p3) * t3);
    };

    float accDist = 0.0f;
    for (int32_t i = 0; i <= nSegs; ++i) {
        const float t = static_cast<float>(i) / static_cast<float>(nSegs);
        samplePosX[i] = evalCatmull(t, 0);
        samplePosY[i] = evalCatmull(t, 1);
        samplePosZ[i] = evalCatmull(t, 2);
        sampleHalfW[i] = evalCatmull(t, 3) * 0.5f;
        if (terrain && terrain->hasHeightfield) {
            const float th = terrain->getHeightAt(samplePosX[i], samplePosZ[i]);
            samplePosY[i] = minf(samplePosY[i], th + waterOffsetY);
        } else {
            samplePosY[i] += waterOffsetY;
        }
        if (i > 0) {
            accDist += hypot2f(samplePosX[i] - samplePosX[i - 1], samplePosZ[i] - samplePosZ[i - 1]);
        }
        sampleLen[i] = accDist;
    }

    for (int32_t i = 0; i <= nSegs; ++i) {
        const int32_t prevI = maxi(0, i - 1);
        const int32_t nextI = mini(nSegs, i + 1);
        const float tx = samplePosX[nextI] - samplePosX[prevI];
        const float tz = samplePosZ[nextI] - samplePosZ[prevI];
        const float tLen = maxf(1e-4f, hypot2f(tx, tz));
        // Lateral vector perpendicular to flow tangent in XZ plane
        latX[i] = -tz / tLen;
        latZ[i] =  tx / tLen;
    }

    // Range 0: Continuous water surface ribbon (3 verts across: Left Bank, Center Channel, Right Bank for subtle center darkening & bank foam)
    rangeStart[0] = outIndexCount;
    const uint32_t wBase = static_cast<uint32_t>(outVertCount);
    for (int32_t i = 0; i <= nSegs; ++i) {
        const float hw = sampleHalfW[i];
        const float vCoord = sampleLen[i] * 0.15f;
        const float wy = samplePosY[i];
        // Left edge (slight shoreline highlight)
        pushVertex(samplePosX[i] - latX[i] * hw, wy, samplePosZ[i] - latZ[i] * hw, 0, 1, 0, 0.0f, vCoord, 0.88f, 0.96f, 1.0f);
        // Deep center channel
        pushVertex(samplePosX[i], wy - 0.02f, samplePosZ[i], 0, 1, 0, 0.5f, vCoord, 0.52f, 0.78f, 0.94f);
        // Right edge
        pushVertex(samplePosX[i] + latX[i] * hw, wy, samplePosZ[i] + latZ[i] * hw, 0, 1, 0, 1.0f, vCoord, 0.88f, 0.96f, 1.0f);
    }
    for (int32_t i = 0; i < nSegs; ++i) {
        const uint32_t r0 = wBase + static_cast<uint32_t>(i * 3);
        const uint32_t r1 = r0 + 3;
        pushTri(r0 + 0, r1 + 0, r0 + 1);
        pushTri(r0 + 1, r1 + 0, r1 + 1);
        pushTri(r0 + 1, r1 + 1, r0 + 2);
        pushTri(r0 + 2, r1 + 1, r1 + 2);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Twin Stone Embankment Walls rising above water edge and extending below riverbed
    rangeStart[1] = outIndexCount;
    const float bd = maxf(0.4f, bankDepth);
    for (int side = -1; side <= 1; side += 2) {
        const float sf = static_cast<float>(side);
        const uint32_t bBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= nSegs; ++i) {
            const float hw = sampleHalfW[i];
            const float ex = samplePosX[i] + sf * latX[i] * hw;
            const float ez = samplePosZ[i] + sf * latZ[i] * hw;
            const float nx = -sf * latX[i];
            const float nz = -sf * latZ[i];
            const float topY = samplePosY[i] + 0.35f;
            const float botY = samplePosY[i] - bd;
            pushVertex(ex, topY, ez, nx, 0.15f, nz, sampleLen[i] * 0.25f, 1.0f, 0.92f, 0.92f, 0.92f);
            pushVertex(ex, botY, ez, nx, 0.15f, nz, sampleLen[i] * 0.25f, 0.0f, 0.76f, 0.78f, 0.80f);
        }
        for (int32_t i = 0; i < nSegs; ++i) {
            const uint32_t c0 = bBase + static_cast<uint32_t>(i * 2);
            const uint32_t c1 = c0 + 2;
            if (side > 0) {
                pushTri(c0, c1, c0 + 1);
                pushTri(c0 + 1, c1, c1 + 1);
            } else {
                pushTri(c0, c0 + 1, c1);
                pushTri(c0 + 1, c1 + 1, c1);
            }
        }
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Outer coping / gravel bank cap
    rangeStart[2] = outIndexCount;
    for (int side = -1; side <= 1; side += 2) {
        const float sf = static_cast<float>(side);
        const uint32_t sBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= nSegs; ++i) {
            const float hw = sampleHalfW[i];
            const float ix = samplePosX[i] + sf * latX[i] * hw;
            const float iz = samplePosZ[i] + sf * latZ[i] * hw;
            const float ox = samplePosX[i] + sf * latX[i] * (hw + 0.65f);
            const float oz = samplePosZ[i] + sf * latZ[i] * (hw + 0.65f);
            const float capY = samplePosY[i] + 0.35f;
            pushVertex(ix, capY, iz, 0, 1, 0, 0.0f, sampleLen[i] * 0.25f, 0.95f, 0.95f, 0.95f);
            pushVertex(ox, capY - 0.04f, oz, 0, 1, 0, 1.0f, sampleLen[i] * 0.25f, 0.85f, 0.85f, 0.85f);
        }
        for (int32_t i = 0; i < nSegs; ++i) {
            const uint32_t c0 = sBase + static_cast<uint32_t>(i * 2);
            const uint32_t c1 = c0 + 2;
            if (side > 0) {
                pushTri(c0, c0 + 1, c1);
                pushTri(c0 + 1, c1 + 1, c1);
            } else {
                pushTri(c0, c1, c0 + 1);
                pushTri(c0 + 1, c1, c1 + 1);
            }
        }
    }
    rangeCount[2] = outIndexCount - rangeStart[2];
    (void)ringVerts;
    return outIndexCount;
}

int32_t HydrologyMeshKernel::buildLakeWaterDisc(
    float radiusX,
    float radiusZ,
    float thickness,
    int32_t radialSegs,
    int32_t ringSegs
) noexcept {
    reset();
    const float rx = maxf(1.0f, radiusX);
    const float rz = maxf(1.0f, radiusZ);
    const float halfT = maxf(0.01f, thickness * 0.5f);
    const int32_t radS = maxi(12, mini(72, radialSegs));
    const int32_t ringS = maxi(1, mini(12, ringSegs));

    rangeStart[0] = outIndexCount;
    // Center hub vertex at top water plane Y = +halfT
    const uint32_t centerIdx = static_cast<uint32_t>(
        pushVertex(0.0f, halfT, 0.0f, 0.0f, 1.0f, 0.0f, 0.5f, 0.5f, 0.72f, 0.88f, 0.98f)
    );

    uint32_t prevRingBase = 0;
    for (int32_t r = 1; r <= ringS; ++r) {
        const float tr = static_cast<float>(r) / static_cast<float>(ringS);
        const uint32_t curBase = static_cast<uint32_t>(outVertCount);
        const float colShade = lerpf(0.74f, 0.98f, tr);
        for (int32_t s = 0; s <= radS; ++s) {
            const float theta = (static_cast<float>(s) / static_cast<float>(radS)) * TWO_PI;
            const float ct = cosf_det(theta), st = sinf_det(theta);
            const float wx = ct * rx * tr;
            const float wz = st * rz * tr;
            pushVertex(
                wx, halfT, wz,
                0.0f, 1.0f, 0.0f,
                0.5f + 0.5f * ct * tr, 0.5f + 0.5f * st * tr,
                colShade, minf(1.0f, colShade + 0.05f), 1.0f
            );
        }

        if (r == 1) {
            for (int32_t s = 0; s < radS; ++s) {
                pushTri(centerIdx, curBase + static_cast<uint32_t>(s + 1), curBase + static_cast<uint32_t>(s));
            }
        } else {
            for (int32_t s = 0; s < radS; ++s) {
                const uint32_t a = prevRingBase + static_cast<uint32_t>(s);
                const uint32_t b = curBase + static_cast<uint32_t>(s);
                const uint32_t c = curBase + static_cast<uint32_t>(s + 1);
                const uint32_t d = prevRingBase + static_cast<uint32_t>(s + 1);
                pushTri(a, c, b);
                pushTri(a, d, c);
            }
        }
        prevRingBase = curBase;
    }

    // Subtle vertical rim skirt so thick lake water never shows gaps on sloped sandy banks
    const uint32_t rimBase = static_cast<uint32_t>(outVertCount);
    for (int32_t s = 0; s <= radS; ++s) {
        const float theta = (static_cast<float>(s) / static_cast<float>(radS)) * TWO_PI;
        const float ct = cosf_det(theta), st = sinf_det(theta);
        const float wx = ct * rx;
        const float wz = st * rz;
        pushVertex(wx,  halfT, wz, ct, 0.0f, st, static_cast<float>(s) / static_cast<float>(radS), 1.0f, 0.85f, 0.94f, 1.0f);
        pushVertex(wx, -halfT, wz, ct, 0.0f, st, static_cast<float>(s) / static_cast<float>(radS), 0.0f, 0.50f, 0.72f, 0.88f);
    }
    for (int32_t s = 0; s < radS; ++s) {
        const uint32_t t0 = rimBase + static_cast<uint32_t>(s * 2);
        pushTri(t0, t0 + 2, t0 + 1);
        pushTri(t0 + 1, t0 + 2, t0 + 3);
    }

    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

} // namespace arscity::world
