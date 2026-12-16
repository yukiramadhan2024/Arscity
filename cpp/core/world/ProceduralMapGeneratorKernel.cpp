#include "core/world/ProceduralMapGeneratorKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void ProceduralMapGeneratorKernel::reset() noexcept {
    outRoadCount = 0;
    outRiverPointCount = 0;
    outMinHeight = 0.0f;
    outMaxHeight = 0.0f;
    outMeanSlopeDeg = 0.0f;
    outErodedSedimentTotal = 0.0f;
}

float ProceduralMapGeneratorKernel::valNoise2D(float x, float z, uint32_t seed) noexcept {
    const int32_t x0 = static_cast<int32_t>(floorf_fast(x));
    const int32_t z0 = static_cast<int32_t>(floorf_fast(z));
    const float fx = x - static_cast<float>(x0);
    const float fz = z - static_cast<float>(z0);
    const float sx = fx * fx * (3.0f - 2.0f * fx);
    const float sz = fz * fz * (3.0f - 2.0f * fz);

    auto h = [&](int32_t ix, int32_t iz) noexcept -> float {
        uint32_t n = static_cast<uint32_t>(ix) * 374761393u + static_cast<uint32_t>(iz) * 668265263u + seed * 1442695041u;
        n = (n ^ (n >> 13)) * 1274126177u;
        n ^= (n >> 16);
        return static_cast<float>(n & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
    };

    const float v00 = h(x0, z0),     v10 = h(x0 + 1, z0);
    const float v01 = h(x0, z0 + 1), v11 = h(x0 + 1, z0 + 1);
    return lerpf(lerpf(v00, v10, sx), lerpf(v01, v11, sx), sz);
}

float ProceduralMapGeneratorKernel::fbmNoise(float x, float z, int32_t octaves, uint32_t seed) noexcept {
    float sum = 0.0f, amp = 0.5f, freq = 1.0f, norm = 0.0f;
    for (int32_t o = 0; o < octaves; ++o) {
        sum += amp * valNoise2D(x * freq, z * freq, seed + static_cast<uint32_t>(o * 101));
        norm += amp;
        amp *= 0.5f;
        freq *= 2.05f;
    }
    return (norm > 1e-6f) ? (sum / norm) : 0.5f;
}

float ProceduralMapGeneratorKernel::ridgedMultifractal(float x, float z, int32_t octaves, uint32_t seed) noexcept {
    float sum = 0.0f, amp = 0.5f, freq = 1.0f, weight = 1.0f, norm = 0.0f;
    for (int32_t o = 0; o < octaves; ++o) {
        float sig = 1.0f - absf(valNoise2D(x * freq, z * freq, seed + static_cast<uint32_t>(o * 211)) * 2.0f - 1.0f);
        sig = sig * sig * weight;
        weight = clampf(sig * 1.4f, 0.1f, 1.0f);
        sum += sig * amp;
        norm += amp;
        amp *= 0.5f;
        freq *= 2.1f;
    }
    return (norm > 1e-6f) ? (sum / norm) : 0.0f;
}

int32_t ProceduralMapGeneratorKernel::generateAndErodeTerrain(
    arscity::terrain::TerrainKernel* terrain,
    int32_t contourStyle,
    int32_t erosionDroplets,
    uint32_t seed
) noexcept {
    if (!terrain || !terrain->hasHeightfield || terrain->segments < 4) return 0;

    const int32_t segs = terrain->segments;
    const int32_t stride = segs + 1;
    const float worldSize = maxf(100.0f, terrain->size);
    const float halfWorld = worldSize * 0.5f;
    const float step = worldSize / static_cast<float>(segs);

    // 1. Base Contour Synthesis
    for (int32_t iz = 0; iz < stride; ++iz) {
        const float wz = -halfWorld + static_cast<float>(iz) * step;
        for (int32_t ix = 0; ix < stride; ++ix) {
            const float wx = -halfWorld + static_cast<float>(ix) * step;
            const float nx = wx * 0.0085f;
            const float nz = wz * 0.0085f;
            const float rNorm = hypot2f(wx, wz) / halfWorld;

            float h = 0.3f;
            if (contourStyle == CONTOUR_RIVER_VALLEY) {
                const float valleyWall = smoothstepf(absf(wx) / halfWorld, 0.18f, 0.85f);
                h = lerpf(-1.6f, 18.0f, valleyWall) + (fbmNoise(nx, nz, 4, seed) - 0.5f) * 6.5f;
            } else if (contourStyle == CONTOUR_HILLS_ERODED) {
                const float centerFade = smoothstepf(rNorm, 0.22f, 0.90f);
                const float ridge = ridgedMultifractal(nx * 1.1f, nz * 1.1f, 4, seed + 17u);
                const float baseFbm = fbmNoise(nx * 0.8f, nz * 0.8f, 3, seed + 59u);
                h = 0.4f + centerFade * (ridge * 34.0f + baseFbm * 8.0f);
            } else if (contourStyle == CONTOUR_ISLAND_CREST) {
                const float radialMask = clampf(1.0f - rNorm * 1.12f, -0.4f, 1.0f);
                const float ridge = ridgedMultifractal(nx * 1.25f, nz * 1.25f, 4, seed + 33u);
                h = lerpf(-5.0f, 22.0f * (0.4f + 0.6f * ridge), smoothstepf(radialMask, -0.3f, 0.9f));
            } else {
                h = 0.3f + (fbmNoise(nx * 0.5f, nz * 0.5f, 2, seed) - 0.5f) * 0.5f;
            }
            terrain->heights[iz * stride + ix] = h;
        }
    }

    // 2. Particle-Based Hydraulic Erosion Droplets (non-allocating grid rain simulation)
    uint32_t rng = seed ? seed : 0xCAFE1234u;
    auto rand01 = [&]() noexcept -> float {
        rng ^= (rng << 13); rng ^= (rng >> 17); rng ^= (rng << 5);
        return static_cast<float>(rng & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
    };

    const int32_t nDrops = maxi(0, mini(6000, erosionDroplets));
    float totalSediment = 0.0f;
    for (int32_t d = 0; d < nDrops; ++d) {
        float px = 1.0f + rand01() * static_cast<float>(segs - 3);
        float pz = 1.0f + rand01() * static_cast<float>(segs - 3);
        float dirX = 0.0f, dirZ = 0.0f, speed = 1.0f, water = 1.0f, sediment = 0.0f;

        for (int32_t life = 0; life < 24; ++life) {
            const int32_t cx = maxi(0, mini(segs - 1, static_cast<int32_t>(px)));
            const int32_t cz = maxi(0, mini(segs - 1, static_cast<int32_t>(pz)));
            const float fx = px - static_cast<float>(cx);
            const float fz = pz - static_cast<float>(cz);

            const float h00 = terrain->heights[cz * stride + cx];
            const float h10 = terrain->heights[cz * stride + cx + 1];
            const float h01 = terrain->heights[(cz + 1) * stride + cx];
            const float h11 = terrain->heights[(cz + 1) * stride + cx + 1];
            const float hCur = lerpf(lerpf(h00, h10, fx), lerpf(h01, h11, fx), fz);

            const float gradX = (h10 - h00) * (1.0f - fz) + (h11 - h01) * fz;
            const float gradZ = (h01 - h00) * (1.0f - fx) + (h11 - h10) * fx;

            dirX = dirX * 0.45f - gradX * 0.55f;
            dirZ = dirZ * 0.45f - gradZ * 0.55f;
            const float dLen = hypot2f(dirX, dirZ);
            if (dLen < 1e-4f) break;
            dirX /= dLen; dirZ /= dLen;

            const float npx = px + dirX;
            const float npz = pz + dirZ;
            if (npx < 1.0f || npx >= static_cast<float>(segs - 1) ||
                npz < 1.0f || npz >= static_cast<float>(segs - 1)) {
                break;
            }

            const int32_t nx = static_cast<int32_t>(npx), nz = static_cast<int32_t>(npz);
            const float nfx = npx - static_cast<float>(nx), nfz = npz - static_cast<float>(nz);
            const float hNew = lerpf(
                lerpf(terrain->heights[nz * stride + nx], terrain->heights[nz * stride + nx + 1], nfx),
                lerpf(terrain->heights[(nz + 1) * stride + nx], terrain->heights[(nz + 1) * stride + nx + 1], nfx),
                nfz
            );
            const float deltaH = hNew - hCur;
            const float cap = maxf(-deltaH * speed * water * 3.5f, 0.02f);

            if (sediment > cap || deltaH > 0.0f) {
                const float dep = (deltaH > 0.0f) ? minf(deltaH, sediment) : (sediment - cap) * 0.25f;
                sediment -= dep;
                terrain->heights[cz * stride + cx] += dep * (1.0f - fx) * (1.0f - fz);
                terrain->heights[cz * stride + cx + 1] += dep * fx * (1.0f - fz);
                terrain->heights[(cz + 1) * stride + cx] += dep * (1.0f - fx) * fz;
                terrain->heights[(cz + 1) * stride + cx + 1] += dep * fx * fz;
                totalSediment += dep;
            } else {
                const float erode = minf((cap - sediment) * 0.22f, -deltaH);
                terrain->heights[cz * stride + cx] -= erode * (1.0f - fx) * (1.0f - fz);
                terrain->heights[cz * stride + cx + 1] -= erode * fx * (1.0f - fz);
                terrain->heights[(cz + 1) * stride + cx] -= erode * (1.0f - fx) * fz;
                terrain->heights[(cz + 1) * stride + cx + 1] -= erode * fx * fz;
                sediment += erode;
            }

            speed = sqrtf_fast(maxf(0.1f, speed * speed + maxf(-deltaH, 0.0f) * 4.0f));
            water *= 0.96f;
            px = npx; pz = npz;
        }
    }

    // Update terrain biome vertex colors & compute min/max/slope statistics
    terrain->updateBiomeColors(false);

    float mn = 1e9f, mx = -1e9f;
    double slopeSum = 0.0;
    const int32_t totalV = stride * stride;
    for (int32_t iz = 0; iz < stride; ++iz) {
        for (int32_t ix = 0; ix < stride; ++ix) {
            const float h = terrain->heights[iz * stride + ix];
            if (h < mn) mn = h;
            if (h > mx) mx = h;
            if (ix > 0 && ix < segs && iz > 0 && iz < segs) {
                const float hx = (terrain->heights[iz * stride + ix + 1] - terrain->heights[iz * stride + ix - 1]) / (2.0f * step);
                const float hz = (terrain->heights[(iz + 1) * stride + ix] - terrain->heights[(iz - 1) * stride + ix]) / (2.0f * step);
                const float deg = atan2f_det(hypot2f(hx, hz), 1.0f) * (180.0f / PI);
                slopeSum += static_cast<double>(deg);
            }
        }
    }
    outMinHeight = mn;
    outMaxHeight = mx;
    outMeanSlopeDeg = static_cast<float>(slopeSum / static_cast<double>(maxi(1, (segs - 1) * (segs - 1))));
    outErodedSedimentTotal = totalSediment;
    return totalV;
}

void ProceduralMapGeneratorKernel::addRoad(float ax, float az, float bx, float bz, int32_t rType) noexcept {
    if (outRoadCount >= MAX_GEN_ROADS) return;
    roadAx[outRoadCount] = ax;
    roadAz[outRoadCount] = az;
    roadBx[outRoadCount] = bx;
    roadBz[outRoadCount] = bz;
    roadTypeCode[outRoadCount] = rType;
    ++outRoadCount;
}

int32_t ProceduralMapGeneratorKernel::generateUrbanSkeleton(
    int32_t patternCode,
    float mapSize,
    int32_t riverMode,
    uint32_t seed
) noexcept {
    outRoadCount = 0;
    outRiverPointCount = 0;
    const float halfSpan = clampf(mapSize * 0.36f, 60.0f, 450.0f);

    if (patternCode == MAPGEN_MALIOBORO_HERITAGE) {
        // Grand Nusantara Heritage North-South Boulevard + Cross Corridors + Alun-Alun Loop
        addRoad(0.0f, -halfSpan, 0.0f, halfSpan, 0);
        addRoad(-halfSpan * 0.85f, -halfSpan * 0.5f, halfSpan * 0.85f, -halfSpan * 0.5f, 1);
        addRoad(-halfSpan * 0.85f,  0.0f,            halfSpan * 0.85f,  0.0f,            0);
        addRoad(-halfSpan * 0.85f,  halfSpan * 0.5f, halfSpan * 0.85f,  halfSpan * 0.5f, 1);
        addRoad(-halfSpan * 0.50f, -halfSpan * 0.8f, -halfSpan * 0.50f, halfSpan * 0.8f, 2);
        addRoad( halfSpan * 0.50f, -halfSpan * 0.8f,  halfSpan * 0.50f, halfSpan * 0.8f, 2);
    } else if (patternCode == MAPGEN_MODERN_GRID) {
        const float step = clampf(halfSpan * 0.45f, 40.0f, 95.0f);
        for (int i = -2; i <= 2; ++i) {
            const float c = static_cast<float>(i) * step;
            const int32_t rType = (i == 0) ? 0 : 1;
            addRoad(-step * 2.0f, c, step * 2.0f, c, rType);
            addRoad(c, -step * 2.0f, c, step * 2.0f, rType);
        }
    } else if (patternCode == MAPGEN_RADIAL_BOULEVARD) {
        const float rInner = halfSpan * 0.36f;
        const float rOuter = halfSpan * 0.78f;
        for (int i = 0; i < 8; ++i) {
            const float a0 = (static_cast<float>(i) / 8.0f) * TWO_PI;
            const float a1 = (static_cast<float>(i + 1) / 8.0f) * TWO_PI;
            addRoad(cosf_det(a0) * rInner, sinf_det(a0) * rInner, cosf_det(a1) * rInner, sinf_det(a1) * rInner, 1);
            addRoad(cosf_det(a0) * rOuter, sinf_det(a0) * rOuter, cosf_det(a1) * rOuter, sinf_det(a1) * rOuter, 1);
            if ((i & 1) == 0) {
                addRoad(cosf_det(a0) * rInner, sinf_det(a0) * rInner, cosf_det(a0) * rOuter, sinf_det(a0) * rOuter, 0);
            }
        }
    } else if (patternCode == MAPGEN_WATERFRONT_COAST) {
        // Coastal esplanade + landward feeder streets
        addRoad(-halfSpan, halfSpan * 0.25f, halfSpan, halfSpan * 0.25f, 0);
        addRoad(-halfSpan, -halfSpan * 0.25f, halfSpan, -halfSpan * 0.25f, 1);
        for (int i = -2; i <= 2; ++i) {
            const float x = static_cast<float>(i) * (halfSpan * 0.38f);
            addRoad(x, -halfSpan * 0.75f, x, halfSpan * 0.25f, 2);
        }
    }

    if (riverMode > 0) {
        const int32_t pts = 12;
        const float amp = (riverMode == 2) ? halfSpan * 0.22f : 0.0f;
        const float phase = static_cast<float>(seed & 0x1Fu) * 0.1f;
        for (int32_t p = 0; p < pts; ++p) {
            const float t = static_cast<float>(p) / static_cast<float>(pts - 1);
            riverZ[p] = lerpf(-halfSpan * 1.1f, halfSpan * 1.1f, t);
            riverX[p] = (riverMode == 1) ? (-halfSpan * 0.35f) : (sinf_det(t * PI * 2.0f + phase) * amp + halfSpan * 0.18f);
        }
        outRiverPointCount = pts;
    }

    return outRoadCount;
}

} // namespace arscity::world
