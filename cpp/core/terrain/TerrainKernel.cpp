#include "core/terrain/TerrainKernel.hpp"

namespace arscity::terrain {

using namespace arscity::math;

namespace {

// Exact Three.js Linear-sRGB equivalents for Arscity's 10 biome hex colors (matches THREE.Color(hex))
constexpr Vec3 C_DEEP_SEA    {0.012983f, 0.076185f, 0.138432f}; // #1E4E68
constexpr Vec3 C_SHALLOW_SEA {0.024158f, 0.144128f, 0.254152f}; // #2B6A8A
constexpr Vec3 C_WET_SAND    {0.822786f, 0.672443f, 0.479320f}; // #EAD6B8
constexpr Vec3 C_DRY_SAND    {0.896269f, 0.783538f, 0.407240f}; // #F3E5AB
constexpr Vec3 C_GRASS_LOW   {0.104616f, 0.262251f, 0.102242f}; // #5B8C5A
constexpr Vec3 C_GRASS_HIGH  {0.074214f, 0.201556f, 0.074214f}; // #4D7C4D
constexpr Vec3 C_CLIFF_LIGHT {0.127438f, 0.174647f, 0.258183f}; // #64748B
constexpr Vec3 C_CLIFF_DARK  {0.063010f, 0.090842f, 0.141263f}; // #475569
constexpr Vec3 C_PEAK_LOW    {0.296138f, 0.381326f, 0.479320f}; // #94A3B8
constexpr Vec3 C_PEAK_HIGH   {0.597202f, 0.665387f, 0.745404f}; // #CBD5E1

inline Vec3 lerpColor(const Vec3& a, const Vec3& b, float t) noexcept {
    return {
        a.x + (b.x - a.x) * t,
        a.y + (b.y - a.y) * t,
        a.z + (b.z - a.z) * t
    };
}

inline float sampleGridBilinear(const float* grid, float gridSize, int32_t segs, float x, float z) noexcept {
    const float half = gridSize * 0.5f;
    const float cx = clampf(x, -half, half);
    const float cz = clampf(z, -half, half);
    const float normX = (cx + half) / gridSize;
    const float normZ = (cz + half) / gridSize;

    const float colF = normX * static_cast<float>(segs);
    const float rowF = normZ * static_cast<float>(segs);
    const int32_t c0 = clampf(floorf_fast(colF), 0.0f, static_cast<float>(segs));
    const int32_t r0 = clampf(floorf_fast(rowF), 0.0f, static_cast<float>(segs));
    const int32_t c1 = mini(segs, c0 + 1);
    const int32_t r1 = mini(segs, r0 + 1);
    const float tx = colF - static_cast<float>(c0);
    const float tz = rowF - static_cast<float>(r0);

    const int32_t stride = segs + 1;
    const float h00 = grid[r0 * stride + c0];
    const float h10 = grid[r0 * stride + c1];
    const float h01 = grid[r1 * stride + c0];
    const float h11 = grid[r1 * stride + c1];

    const float h0 = h00 * (1.0f - tx) + h10 * tx;
    const float h1 = h01 * (1.0f - tx) + h11 * tx;
    return h0 * (1.0f - tz) + h1 * tz;
}

} // namespace

void TerrainKernel::configure(float worldSize, int32_t gridSegments) noexcept {
    size = worldSize > 10.0f ? worldSize : 400.0f;
    segments = maxi(2, mini(MAX_GRID_SEGMENTS, gridSegments));
    const int32_t stride = segments + 1;
    vertCount = stride * stride;
    hasHeightfield = true;
    for (int32_t i = 0; i < vertCount; ++i) {
        heights[i] = 0.0f;
        normals[i * 3 + 0] = 0.0f;
        normals[i * 3 + 1] = 1.0f;
        normals[i * 3 + 2] = 0.0f;
        colors[i * 3 + 0] = C_GRASS_LOW.x;
        colors[i * 3 + 1] = C_GRASS_LOW.y;
        colors[i * 3 + 2] = C_GRASS_LOW.z;
        roadDesignY[i] = 0.0f;
        hasRoadDesign[i] = 0;
        roadBedMask[i] = 0;
    }
}

void TerrainKernel::clearRoadBedMask() noexcept {
    const int32_t limit = vertCount > 0 ? vertCount : MAX_TERRAIN_VERTS;
    for (int32_t i = 0; i < limit; ++i) {
        roadDesignY[i] = 0.0f;
        hasRoadDesign[i] = 0;
        roadBedMask[i] = 0;
    }
}

void TerrainKernel::setRoadDesignEntry(int32_t idx, float designY, uint8_t isBed) noexcept {
    if (idx < 0 || idx >= MAX_TERRAIN_VERTS) return;
    roadDesignY[idx] = designY;
    hasRoadDesign[idx] = 1;
    if (isBed != 0) roadBedMask[idx] = 1;
}

int32_t TerrainKernel::addRoadGradeSegment(
    float ax,
    float az,
    float ay,
    float bx,
    float bz,
    float by
) noexcept {
    if (roadSegCount >= MAX_ROAD_GRADE_SEGS) return -1;
    const int32_t idx = roadSegCount++;
    roadSegs[idx] = {ax, az, ay, bx, bz, by};
    return idx;
}

int32_t TerrainKernel::addProtectedCircle(
    float x,
    float z,
    float innerR,
    float outerR,
    float y
) noexcept {
    if (protectedCircleCount >= MAX_PROTECTED_CIRCLES) return -1;
    const int32_t idx = protectedCircleCount++;
    protectedCircles[idx] = {x, z, innerR, outerR, y};
    return idx;
}

bool TerrainKernel::addLake(float x, float z, float radius, float waterLevelY) noexcept {
    if (lakeCount >= MAX_LAKE_BASINS) return false;
    lakes[lakeCount++] = {x, z, radius, waterLevelY};
    return true;
}

float TerrainKernel::getHeightAt(float x, float z) const noexcept {
    if (!hasHeightfield || vertCount <= 0) return 0.0f;
    const float half = size * 0.5f;
    if (x < -half || x > half || z < -half || z > half) return 0.0f;
    return sampleGridBilinear(heights, size, segments, x, z);
}

float TerrainKernel::getDesignHeightAt(float x, float z) const noexcept {
    if (!hasHeightfield || vertCount <= 0) return 0.0f;
    const float half = size * 0.5f;
    if (x < -half || x > half || z < -half || z > half) return 0.0f;
    const float normX = clampf((x + half) / size, 0.0f, 1.0f);
    const float normZ = clampf((z + half) / size, 0.0f, 1.0f);
    const float colF = normX * static_cast<float>(segments);
    const float rowF = normZ * static_cast<float>(segments);
    const int32_t c0 = clampf(floorf_fast(colF), 0.0f, static_cast<float>(segments));
    const int32_t r0 = clampf(floorf_fast(rowF), 0.0f, static_cast<float>(segments));
    const int32_t c1 = mini(segments, c0 + 1);
    const int32_t r1 = mini(segments, r0 + 1);
    const int32_t stride = segments + 1;
    const int32_t i00 = r0 * stride + c0;
    const int32_t i10 = r0 * stride + c1;
    const int32_t i01 = r1 * stride + c0;
    const int32_t i11 = r1 * stride + c1;

    const float tx = colF - static_cast<float>(c0);
    const float tz = rowF - static_cast<float>(r0);
    const float h00 = hasRoadDesign[i00] ? roadDesignY[i00] : heights[i00];
    const float h10 = hasRoadDesign[i10] ? roadDesignY[i10] : heights[i10];
    const float h01 = hasRoadDesign[i01] ? roadDesignY[i01] : heights[i01];
    const float h11 = hasRoadDesign[i11] ? roadDesignY[i11] : heights[i11];
    const float h0 = h00 * (1.0f - tx) + h10 * tx;
    const float h1 = h01 * (1.0f - tx) + h11 * tx;
    return h0 * (1.0f - tz) + h1 * tz;
}

float TerrainKernel::getMaxDesignOrPhysHeightAt(float x, float z) const noexcept {
    const float physY = getHeightAt(x, z);
    const float designY = getDesignHeightAt(x, z);
    return maxf(designY, physY);
}

void TerrainKernel::computeVertexNormals() noexcept {
    const int32_t stride = segments + 1;
    const float step = size / static_cast<float>(maxi(1, segments));
    const float twoStep = step * 2.0f;

    for (int32_t r = 0; r < stride; ++r) {
        const int32_t rPrev = maxi(0, r - 1);
        const int32_t rNext = mini(segments, r + 1);
        const float dz = (rNext == rPrev) ? step : static_cast<float>(rNext - rPrev) * step;

        for (int32_t c = 0; c < stride; ++c) {
            const int32_t cPrev = maxi(0, c - 1);
            const int32_t cNext = mini(segments, c + 1);
            const float dx = (cNext == cPrev) ? step : static_cast<float>(cNext - cPrev) * step;

            const float hL = heights[r * stride + cPrev];
            const float hR = heights[r * stride + cNext];
            const float hU = heights[rPrev * stride + c];
            const float hD = heights[rNext * stride + c];

            const float dhdx = (hR - hL) / (dx > 1e-4f ? dx : twoStep);
            const float dhdz = (hD - hU) / (dz > 1e-4f ? dz : twoStep);

            const Vec3 n = Vec3(-dhdx, 1.0f, -dhdz).normalized({0.0f, 1.0f, 0.0f});
            const int32_t idx = (r * stride + c) * 3;
            normals[idx + 0] = n.x;
            normals[idx + 1] = n.y;
            normals[idx + 2] = n.z;
        }
    }
}

void TerrainKernel::updateBiomeColors(bool isCoastalPreset) noexcept {
    if (vertCount <= 0) return;
    computeVertexNormals();

    const int32_t stride = segments + 1;
    const float half = size * 0.5f;
    const float step = size / static_cast<float>(maxi(1, segments));
    const int32_t beachRadiusCells = maxi(2, static_cast<int32_t>(floorf_fast(28.0f / maxf(0.5f, step)) + 1.0f));
    constexpr int32_t INF_CELLS = 1000000;

    bool hasSeaWater = false;
    for (int32_t i = 0; i < vertCount; ++i) {
        const bool isRoadTrench =
            roadBedMask[i] != 0 || (hasRoadDesign[i] != 0 && roadDesignY[i] >= -0.25f);
        if (heights[i] < -0.35f && !isRoadTrench) {
            chamferDist[i] = 0;
            hasSeaWater = true;
        } else {
            chamferDist[i] = INF_CELLS;
        }
    }

    // O(N) 2-pass Manhattan chamfer distance transform to underwater shoreline vertices
    if (hasSeaWater) {
        for (int32_t r = 0; r < stride; ++r) {
            for (int32_t c = 0; c < stride; ++c) {
                const int32_t idx = r * stride + c;
                int32_t d = chamferDist[idx];
                if (r > 0) d = mini(d, chamferDist[idx - stride] + 1);
                if (c > 0) d = mini(d, chamferDist[idx - 1] + 1);
                chamferDist[idx] = d;
            }
        }
        for (int32_t r = stride - 1; r >= 0; --r) {
            for (int32_t c = stride - 1; c >= 0; --c) {
                const int32_t idx = r * stride + c;
                int32_t d = chamferDist[idx];
                if (r < stride - 1) d = mini(d, chamferDist[idx + stride] + 1);
                if (c < stride - 1) d = mini(d, chamferDist[idx + 1] + 1);
                chamferDist[idx] = d;
            }
        }
    }

    for (int32_t r = 0; r < stride; ++r) {
        const float vz = -half + static_cast<float>(r) * step;
        for (int32_t c = 0; c < stride; ++c) {
            const float vx = -half + static_cast<float>(c) * step;
            const int32_t i = r * stride + c;
            const float y = heights[i];
            const float ny = clampf(absf(normals[i * 3 + 1]), 0.0f, 1.0f);
            const float slopeDeg = acosf_det(ny) * RAD_TO_DEG;

            bool nearLakeShore = false;
            bool underLakeWater = false;
            for (int32_t l = 0; l < lakeCount; ++l) {
                const LakeBasin& lake = lakes[l];
                const float d = hypot2f(vx - lake.x, vz - lake.z);
                if (d <= lake.radius * 0.92f && y < lake.waterLevelY - 0.15f) {
                    underLakeWater = true;
                    break;
                } else if (d <= lake.radius + 6.0f && y <= lake.waterLevelY + 1.25f) {
                    nearLakeShore = true;
                }
            }

            const bool isNearCoastWater =
                nearLakeShore ||
                (hasSeaWater && chamferDist[i] <= beachRadiusCells) ||
                isCoastalPreset;

            const bool isRoadTrench =
                roadBedMask[i] != 0 || (hasRoadDesign[i] != 0 && roadDesignY[i] >= -0.25f);
            const float effY = isRoadTrench ? maxf(y, roadDesignY[i]) : y;

            Vec3 col;
            if (effY < -0.35f || underLakeWater) {
                const float t = clampf((effY + 3.2f) / (-0.35f + 3.2f), 0.0f, 1.0f);
                col = lerpColor(C_DEEP_SEA, C_SHALLOW_SEA, t);
            } else if ((effY <= 1.50f && isNearCoastWater) || nearLakeShore) {
                const float t = clampf((effY + 0.35f) / (1.50f + 0.35f), 0.0f, 1.0f);
                col = lerpColor(C_WET_SAND, C_DRY_SAND, t);
            } else if (effY > 36.0f) {
                const float t = clampf((effY - 36.0f) / 10.0f, 0.0f, 1.0f);
                col = lerpColor(C_PEAK_LOW, C_PEAK_HIGH, t);
            } else if (slopeDeg >= 28.0f || (effY > 16.0f && slopeDeg >= 5.5f)) {
                const float t = clampf((slopeDeg - 12.0f) / 28.0f, 0.0f, 1.0f);
                col = lerpColor(C_CLIFF_LIGHT, C_CLIFF_DARK, t);
            } else {
                const float t = clampf((effY - 1.50f) / (14.0f - 1.50f), 0.0f, 1.0f);
                col = lerpColor(C_GRASS_LOW, C_GRASS_HIGH, t);
            }

            colors[i * 3 + 0] = col.x;
            colors[i * 3 + 1] = col.y;
            colors[i * 3 + 2] = col.z;
        }
    }
}

void TerrainKernel::applySculptBrush(
    int32_t mode,
    float centerX,
    float centerZ,
    float radius,
    float strength,
    float targetHeight
) noexcept {
    if (vertCount <= 0 || radius <= 0.1f) return;

    const int32_t stride = segments + 1;
    const float half = size * 0.5f;
    const float step = size / static_cast<float>(maxi(1, segments));
    const float rSq = radius * radius;

    // Limit scan strictly to brush AABB bounding indices (huge speedup on 320x320 grids!)
    const int32_t cMin = maxi(0, static_cast<int32_t>(floorf_fast(((centerX - radius) + half) / step)));
    const int32_t cMax = mini(segments, static_cast<int32_t>(floorf_fast(((centerX + radius) + half) / step) + 1.0f));
    const int32_t rMin = maxi(0, static_cast<int32_t>(floorf_fast(((centerZ - radius) + half) / step)));
    const int32_t rMax = mini(segments, static_cast<int32_t>(floorf_fast(((centerZ + radius) + half) / step) + 1.0f));

    if (mode == BRUSH_SMOOTH) {
        const int32_t srMin = maxi(0, rMin - 1);
        const int32_t srMax = mini(segments, rMax + 1);
        const int32_t scMin = maxi(0, cMin - 1);
        const int32_t scMax = mini(segments, cMax + 1);
        for (int32_t r = srMin; r <= srMax; ++r) {
            for (int32_t c = scMin; c <= scMax; ++c) {
                scratchHeights[r * stride + c] = heights[r * stride + c];
            }
        }
        const float smoothRate = clampf((strength != 0.0f ? strength : 1.0f) * 0.4f, 0.15f, 0.85f);
        for (int32_t r = rMin; r <= rMax; ++r) {
            const float vz = -half + static_cast<float>(r) * step;
            for (int32_t c = cMin; c <= cMax; ++c) {
                const int32_t idx = r * stride + c;
                if (idx >= vertCount) continue;
                const float vx = -half + static_cast<float>(c) * step;
                const float dist = hypot2f(vx - centerX, vz - centerZ);
                if (dist > radius) continue;

                const float falloff = 0.5f * (1.0f + cosf_det(PI * (dist / maxf(0.1f, radius))));
                const int32_t rPrev = maxi(0, r - 1);
                const int32_t rNext = mini(segments, r + 1);
                const int32_t cPrev = maxi(0, c - 1);
                const int32_t cNext = mini(segments, c + 1);
                const float avgNeighborY =
                    (scratchHeights[rPrev * stride + c] +
                     scratchHeights[rNext * stride + c] +
                     scratchHeights[r * stride + cPrev] +
                     scratchHeights[r * stride + cNext]) *
                    0.25f;
                const float curY = scratchHeights[idx];
                heights[idx] = lerpf(curY, avgNeighborY, falloff * smoothRate);
            }
        }
        return;
    }

    const float lakeWaterY = targetHeight;

    for (int32_t r = rMin; r <= rMax; ++r) {
        const float vz = -half + static_cast<float>(r) * step;
        for (int32_t c = cMin; c <= cMax; ++c) {
            const int32_t idx = r * stride + c;
            if (idx >= vertCount) continue;
            const float vx = -half + static_cast<float>(c) * step;
            const float dx = vx - centerX;
            const float dz = vz - centerZ;
            const float dSq = dx * dx + dz * dz;
            if (dSq > rSq) continue;

            const float dist = sqrtf_fast(dSq);
            const float normDist = dist / maxf(0.1f, radius);
            const float falloff = 0.5f * (1.0f + cosf_det(PI * normDist));
            float y = heights[idx];

            switch (mode) {
                case BRUSH_RAISE:
                    y = y < -0.15f ? minf(y + strength * falloff, -0.22f) : y + strength * falloff;
                    break;
                case BRUSH_LOWER:
                    y = y - strength * falloff;
                    break;
                case BRUSH_FLATTEN:
                    y = y + (targetHeight - y) * falloff;
                    break;
                case BRUSH_MOUNTAIN: {
                    const float ridgeWave =
                        1.0f +
                        0.22f * sinf_det(vx * 0.14f + vz * 0.11f) +
                        0.15f * cosf_det(vx * 0.08f - vz * 0.13f);
                    const float peakLift = maxf(2.5f, strength * 3.8f) * powf_det(falloff, 1.15f) * ridgeWave;
                    y = minf(42.0f, maxf(y, maxf(0.0f, y) + peakLift));
                    break;
                }
                case BRUSH_LAKE: {
                    float desiredY = y;
                    if (normDist <= 0.72f) {
                        const float innerT = normDist / 0.72f;
                        const float dishDepth = 2.2f * (1.0f - innerT * innerT * 0.65f);
                        desiredY = lakeWaterY - dishDepth;
                    } else {
                        const float rimT = (normDist - 0.72f) / 0.28f;
                        const float smoothRim = rimT * rimT * (3.0f - 2.0f * rimT);
                        desiredY = lerpf(lakeWaterY - 0.55f, maxf(lakeWaterY + 0.45f, y), smoothRim);
                    }
                    const float carveBlend = minf(1.0f, maxf(0.45f, strength * 0.5f)) * falloff;
                    y = lerpf(y, desiredY, carveBlend);
                    break;
                }
                case BRUSH_BEACH: {
                    const float wave = sinf_det(((vx - centerX) + (vz - centerZ)) * 0.08f) * 0.12f;
                    const float beachTargetY = normDist < 0.65f
                        ? 0.40f + (1.0f - normDist / 0.65f) * 0.95f + wave
                        : lerpf(0.40f, -1.15f, (normDist - 0.65f) / 0.35f);
                    const float speed = minf(1.0f, maxf(0.45f, strength * 0.55f)) * falloff;
                    y = lerpf(y, beachTargetY, speed);
                    break;
                }
                case BRUSH_ISLAND: {
                    float islandTargetY = 0.0f;
                    if (normDist <= 0.48f) {
                        islandTargetY = 1.55f + (1.0f - normDist / 0.48f) * 2.2f;
                    } else if (normDist <= 0.82f) {
                        const float beachT = (normDist - 0.48f) / 0.34f;
                        islandTargetY = lerpf(1.55f, 0.35f, beachT);
                    } else {
                        const float seaT = (normDist - 0.82f) / 0.18f;
                        islandTargetY = lerpf(0.35f, -1.25f, seaT);
                    }
                    const float raiseSpeed = minf(1.0f, maxf(0.55f, strength * 0.6f)) * falloff;
                    y = lerpf(y, islandTargetY, raiseSpeed);
                    break;
                }
                case BRUSH_RIVER: {
                    constexpr float riverDepth = -1.8f;
                    if (y > riverDepth) {
                        const float excavateSpeed = minf(1.0f, (strength != 0.0f ? strength : 1.2f) * 0.45f);
                        const float newY = y + (riverDepth - y) * falloff * excavateSpeed;
                        y = maxf(riverDepth, newY);
                    }
                    break;
                }
                default:
                    break;
            }
            heights[idx] = y;
        }
    }
}

namespace {

inline float computeGeographicPresetElevationC(
    int32_t presetMode,
    float vx,
    float vz,
    float mapSize
) noexcept {
    const float half = maxf(100.0f, mapSize * 0.5f);
    const float nx = vx / half;
    const float nz = vz / half;
    const float r = hypot2f(nx, nz);
    const float angle = atan2f_det(nz, nx);
    const float waveFine =
        sinf_det(vx * 0.032f) * cosf_det(vz * 0.032f) * 1.2f +
        sinf_det(vx * 0.06f + vz * 0.045f) * 0.65f;

    switch (presetMode) {
        case 0: { // mainland
            if (r <= 0.45f) {
                return 2.4f + sinf_det(vx * 0.015f) * cosf_det(vz * 0.015f) * 0.4f;
            }
            const float t = clampf((r - 0.45f) / 0.55f, 0.0f, 1.0f);
            const float smooth = t * t * (3.0f - 2.0f * t);
            return 2.4f + smooth * 11.5f + maxf(0.0f, waveFine * smooth * 1.6f);
        }
        case 1: { // coastal_beach
            const float coastLineZ = half * (0.22f + 0.09f * sinf_det(nx * PI * 1.5f) + 0.05f * cosf_det(nx * PI * 2.5f));
            const float distInland = coastLineZ - vz;
            if (distInland < -18.0f) {
                const float seaT = clampf((-distInland - 18.0f) / (half * 0.45f), 0.0f, 1.0f);
                return lerpf(-0.55f, -2.6f, seaT);
            }
            if (distInland <= 0.0f) {
                return lerpf(-0.55f, 0.25f, (distInland + 18.0f) / 18.0f);
            }
            if (distInland <= 22.0f) {
                return lerpf(0.28f, 1.60f, distInland / 22.0f);
            }
            const float inlandT = clampf((distInland - 22.0f) / (half * 1.05f), 0.0f, 1.0f);
            if (inlandT <= 0.52f) {
                return lerpf(1.65f, 6.5f, inlandT / 0.52f) + waveFine * 0.35f;
            }
            const float mtnT = (inlandT - 0.52f) / 0.48f;
            const float smoothMtn = mtnT * mtnT * (3.0f - 2.0f * mtnT);
            return 6.5f + smoothMtn * 22.0f + waveFine * 1.8f;
        }
        case 2: { // island
            const float coastR = 0.68f + 0.08f * sinf_det(angle * 3.0f + 0.5f) + 0.05f * cosf_det(angle * 2.0f - 0.4f);
            const float distFromCoast = (coastR - r) * half;
            if (distFromCoast < -14.0f) {
                const float seaT = clampf((-distFromCoast - 14.0f) / (half * 0.3f), 0.0f, 1.0f);
                return lerpf(-0.55f, -2.8f, seaT);
            }
            if (distFromCoast <= 0.0f) {
                return lerpf(-0.55f, 0.25f, (distFromCoast + 14.0f) / 14.0f);
            }
            if (distFromCoast <= 20.0f) {
                return lerpf(0.28f, 1.60f, distFromCoast / 20.0f);
            }
            const float baseLowland = 1.65f + minf(4.5f, (distFromCoast - 20.0f) * 0.08f);
            const float dPeak = hypot2f(nx, nz + 0.22f);
            const float peakLift = dPeak < 0.38f
                ? powf_det(0.5f * (1.0f + cosf_det(PI * (dPeak / 0.38f))), 1.2f) * 21.5f
                : 0.0f;
            return baseLowland + peakLift + waveFine * 0.4f;
        }
        case 3: { // archipelago
            struct IslandSpec { float cx, cz, rad, peakH; };
            constexpr IslandSpec islands[5] = {
                { 0.0f,   0.0f,  0.36f,  5.5f },
                {-0.52f, -0.46f, 0.26f, 22.0f },
                { 0.54f, -0.44f, 0.25f, 19.5f },
                {-0.50f,  0.48f, 0.24f, 16.0f },
                { 0.50f,  0.50f, 0.26f,  8.5f },
            };
            float maxElev = -2.4f;
            for (int32_t k = 0; k < 5; ++k) {
                const float dx = nx - islands[k].cx;
                const float dz = nz - islands[k].cz;
                const float a = atan2f_det(dz, dx);
                const float localRad = islands[k].rad * (1.0f + 0.10f * sinf_det(a * 3.0f + islands[k].cx * 4.0f));
                const float d = hypot2f(dx, dz);
                const float inlandM = (localRad - d) * half;
                float islElev = -2.4f;
                if (inlandM < -12.0f) {
                    islElev = -2.4f;
                } else if (inlandM <= 0.0f) {
                    islElev = lerpf(-0.55f, 0.25f, (inlandM + 12.0f) / 12.0f);
                } else if (inlandM <= 16.0f) {
                    islElev = lerpf(0.28f, 1.58f, inlandM / 16.0f);
                } else {
                    const float coreRatio = clampf(1.0f - d / maxf(0.05f, localRad * 0.72f), 0.0f, 1.0f);
                    const float smoothCore = coreRatio * coreRatio * (3.0f - 2.0f * coreRatio);
                    islElev = 1.65f + smoothCore * islands[k].peakH + waveFine * 0.4f;
                }
                if (islElev > maxElev) maxElev = islElev;
            }
            return maxElev;
        }
        case 4: { // mountain_valley
            const float valleyDist = hypot2f(nx * 0.85f, nz * 1.05f);
            if (valleyDist <= 0.32f) {
                return 2.6f + sinf_det(vx * 0.02f) * cosf_det(vz * 0.02f) * 0.45f;
            }
            const float mtnT = clampf((valleyDist - 0.32f) / 0.65f, 0.0f, 1.0f);
            const float smooth = mtnT * mtnT * (3.0f - 2.0f * mtnT);
            const float ridgeMod = 0.82f + 0.28f * sinf_det(angle * 4.0f + 0.6f) + 0.15f * cosf_det(angle * 3.0f);
            return minf(41.5f, 2.6f + smooth * 37.5f * ridgeMod + waveFine * 1.6f * smooth);
        }
        case 5: { // caldera_lake
            if (r <= 0.22f) {
                const float lakeT = r / 0.22f;
                return lerpf(1.8f, 5.1f, lakeT * lakeT);
            }
            if (r <= 0.34f) {
                const float terraceT = (r - 0.22f) / 0.12f;
                return lerpf(5.1f, 8.5f, terraceT);
            }
            if (r <= 0.76f) {
                const float ringPhase = sinf_det(((r - 0.34f) / 0.42f) * PI);
                const float ridgeVar = 0.88f + 0.18f * cosf_det(angle * 5.0f);
                return 8.5f + ringPhase * 26.5f * ridgeVar + waveFine * 1.2f;
            }
            const float outerT = clampf((r - 0.76f) / 0.24f, 0.0f, 1.0f);
            if (nz > 0.45f) {
                return lerpf(8.5f, -1.2f, outerT);
            }
            return lerpf(8.5f, 1.1f, outerT);
        }
        default:
            return 0.0f;
    }
}

} // namespace

void TerrainKernel::expandMapBoundsBilinear(
    float oldSize,
    int32_t oldSegments,
    float newSize,
    int32_t newSegments,
    int32_t presetMode,
    float centerBefore
) noexcept {
    const int32_t safeOldSegs = maxi(2, mini(MAX_GRID_SEGMENTS, oldSegments));
    const int32_t safeNewSegs = maxi(2, mini(MAX_GRID_SEGMENTS, newSegments));
    const int32_t oldCount = (safeOldSegs + 1) * (safeOldSegs + 1);
    for (int32_t i = 0; i < oldCount; ++i) {
        scratchHeights[i] = heights[i];
    }

    size = newSize;
    segments = safeNewSegs;
    const int32_t newStride = safeNewSegs + 1;
    vertCount = newStride * newStride;
    hasHeightfield = true;

    const float oldHalf = oldSize * 0.5f;
    const float newHalf = newSize * 0.5f;
    const float step = newSize / static_cast<float>(safeNewSegs);
    const float beltSpan = maxf(10.0f, (newSize - oldSize) * 0.5f);

    for (int32_t r = 0; r < newStride; ++r) {
        const float vz = -newHalf + static_cast<float>(r) * step;
        for (int32_t c = 0; c < newStride; ++c) {
            const float vx = -newHalf + static_cast<float>(c) * step;
            const int32_t idx = r * newStride + c;

            if (absf(vx) < 1e-4f && absf(vz) < 1e-4f) {
                heights[idx] = centerBefore;
                hasRoadDesign[idx] = 0;
                roadBedMask[idx] = 0;
                continue;
            }

            if (absf(vx) <= oldHalf && absf(vz) <= oldHalf) {
                // Inside previous bounds: 100% lossless bilinear preservation
                heights[idx] = sampleGridBilinear(scratchHeights, oldSize, safeOldSegs, vx, vz);
            } else {
                const float edgeX = clampf(vx, -oldHalf, oldHalf);
                const float edgeZ = clampf(vz, -oldHalf, oldHalf);
                const float edgeY = sampleGridBilinear(scratchHeights, oldSize, safeOldSegs, edgeX, edgeZ);
                const float distOut = hypot2f(vx - edgeX, vz - edgeZ);
                const float tOut = clampf(distOut / beltSpan, 0.0f, 1.0f);
                const float smoothT = tOut * tOut * (3.0f - 2.0f * tOut);

                float outerBiomeY = edgeY;
                if (presetMode != 0) {
                    outerBiomeY = computeGeographicPresetElevationC(presetMode, vx, vz, newSize);
                } else {
                    const float angle = atan2f_det(vz, vx);
                    const float wave = sinf_det(vx * 0.03f) * cosf_det(vz * 0.03f) * 1.2f;
                    if (vz <= 0.0f) {
                        outerBiomeY = 14.5f + tOut * 16.5f * (0.85f + 0.2f * cosf_det(angle * 3.0f)) + wave;
                    } else if (tOut < 0.62f) {
                        outerBiomeY = lerpf(1.55f, 0.32f, tOut / 0.62f);
                    } else {
                        outerBiomeY = lerpf(0.25f, -1.65f, (tOut - 0.62f) / 0.38f);
                    }
                }
                heights[idx] = lerpf(edgeY, outerBiomeY, smoothT);
            }
            hasRoadDesign[idx] = 0;
            roadBedMask[idx] = 0;
        }
    }
}

int32_t TerrainKernel::gradeRoadCorridor(float halfWidth, float shoulderWidth) noexcept {
    if (!hasHeightfield || vertCount <= 0 || roadSegCount <= 0) return 0;

    const float baseHalfWidth = maxf(0.5f, halfWidth);
    const float maxBedHalfWidth = baseHalfWidth + 2.5f;
    const float totalRadius = maxf(maxBedHalfWidth + 1.5f, baseHalfWidth + maxf(2.0f, shoulderWidth));
    const float step = size / static_cast<float>(maxi(1, segments));
    const float pad = totalRadius + step;

    float minX = 1e9f, maxX = -1e9f;
    float minZ = 1e9f, maxZ = -1e9f;
    for (int32_t s = 0; s < roadSegCount; ++s) {
        const RoadGradeSeg& seg = roadSegs[s];
        minX = minf(minX, minf(seg.ax - pad, seg.bx - pad));
        maxX = maxf(maxX, maxf(seg.ax + pad, seg.bx + pad));
        minZ = minf(minZ, minf(seg.az - pad, seg.bz - pad));
        maxZ = maxf(maxZ, maxf(seg.az + pad, seg.bz + pad));
    }

    const float half = size * 0.5f;
    const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast((minX + half) / step)));
    const int32_t maxCol = mini(segments, static_cast<int32_t>(floorf_fast((maxX + half) / step) + 1.0f));
    const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast((minZ + half) / step)));
    const int32_t maxRow = mini(segments, static_cast<int32_t>(floorf_fast((maxZ + half) / step) + 1.0f));
    const int32_t stride = segments + 1;

    int32_t modifiedCount = 0;

    for (int32_t r = minRow; r <= maxRow; ++r) {
        const float vz = -half + static_cast<float>(r) * step;
        for (int32_t c = minCol; c <= maxCol; ++c) {
            const int32_t idx = r * stride + c;
            if (idx >= vertCount) continue;

            const float currentY = heights[idx];
            const float effectiveCurrentY = hasRoadDesign[idx] ? roadDesignY[idx] : currentY;
            if (effectiveCurrentY < -0.25f) continue;

            const float vx = -half + static_cast<float>(c) * step;

            float minDistSq = 1e30f;
            float targetRoadY = effectiveCurrentY;
            float closestSegLowY = effectiveCurrentY;
            float closestSegLen = 1e9f;
            float closestSegSlope = 0.0f;

            for (int32_t s = 0; s < roadSegCount; ++s) {
                const RoadGradeSeg& seg = roadSegs[s];
                const float dx = seg.bx - seg.ax;
                const float dz = seg.bz - seg.az;
                const float l2 = dx * dx + dz * dz;
                float tProj = 0.0f;
                if (l2 > 1e-6f) {
                    tProj = clampf(((vx - seg.ax) * dx + (vz - seg.az) * dz) / l2, 0.0f, 1.0f);
                }
                const float rx = vx - (seg.ax + tProj * dx);
                const float rz = vz - (seg.az + tProj * dz);
                const float dSq = rx * rx + rz * rz;
                if (dSq < minDistSq) {
                    minDistSq = dSq;
                    targetRoadY = lerpf(seg.ay, seg.by, tProj);
                    closestSegLowY = minf(seg.ay, seg.by);
                    const float segLen = sqrtf_fast(l2);
                    closestSegLen = segLen;
                    closestSegSlope = absf(seg.by - seg.ay) / maxf(0.1f, segLen);
                }
            }

            const float minDist = sqrtf_fast(minDistSq);
            if (minDist >= totalRadius) continue;

            const bool isElevatedOrSloped = absf(targetRoadY) >= 0.08f || closestSegSlope > 0.015f;
            const float effectiveBedHalfWidth = isElevatedOrSloped ? maxBedHalfWidth : baseHalfWidth + 0.35f;
            const float effectiveShoulderSpan = maxf(0.5f, totalRadius - effectiveBedHalfWidth);

            float desiredY = currentY;
            if (minDist <= effectiveBedHalfWidth) {
                const float localLowRefY = closestSegLen <= 6.0f ? minf(targetRoadY, closestSegLowY) : targetRoadY;
                const bool isDryLand = localLowRefY >= -0.05f;
                const float recessDepth = (isDryLand && !isElevatedOrSloped) ? 0.16f : 0.36f;
                float recessedBedY = localLowRefY - recessDepth;
                if (isDryLand) {
                    recessedBedY = maxf(recessedBedY, -0.32f);
                }
                desiredY = recessedBedY;
                roadDesignY[idx] = targetRoadY;
                hasRoadDesign[idx] = 1;
                roadBedMask[idx] = 1;
            } else {
                if (roadBedMask[idx] != 0) continue;
                const float ratio = (minDist - effectiveBedHalfWidth) / effectiveShoulderSpan;
                const float blend = 0.5f * (1.0f + cosf_det(PI * clampf(ratio, 0.0f, 1.0f)));
                const float shoulderStartY = (!isElevatedOrSloped && targetRoadY >= -0.05f)
                    ? targetRoadY
                    : (targetRoadY - 0.16f);
                desiredY = lerpf(currentY, shoulderStartY, blend);
            }

            if (absf(desiredY - currentY) > 1e-4f) {
                heights[idx] = desiredY;
                modifiedCount++;
            }
        }
    }

    if (modifiedCount > 0) {
        computeVertexNormals();
    }
    return modifiedCount;
}

int32_t TerrainKernel::gradeCircularPad(
    float cx,
    float cz,
    float targetY,
    float flatRadius,
    float blendWidth,
    bool recessBed
) noexcept {
    if (!hasHeightfield || vertCount <= 0 || targetY < -0.20f) return 0;

    const float totalR = maxf(0.5f, flatRadius) + maxf(0.5f, blendWidth);
    const float half = size * 0.5f;
    const float step = size / static_cast<float>(maxi(1, segments));
    const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast((cx - totalR + half) / step)));
    const int32_t maxCol = mini(segments, static_cast<int32_t>(floorf_fast((cx + totalR + half) / step) + 1.0f));
    const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast((cz - totalR + half) / step)));
    const int32_t maxRow = mini(segments, static_cast<int32_t>(floorf_fast((cz + totalR + half) / step) + 1.0f));
    const int32_t stride = segments + 1;

    int32_t modifiedCount = 0;

    for (int32_t r = minRow; r <= maxRow; ++r) {
        const float vz = -half + static_cast<float>(r) * step;
        for (int32_t c = minCol; c <= maxCol; ++c) {
            const int32_t idx = r * stride + c;
            if (idx >= vertCount) continue;

            const float currentY = heights[idx];
            const float effectiveCurrentY = hasRoadDesign[idx] ? roadDesignY[idx] : currentY;
            if (effectiveCurrentY < -0.25f) continue;

            const float vx = -half + static_cast<float>(c) * step;
            const float dist = hypot2f(vx - cx, vz - cz);
            if (dist >= totalR) continue;

            float desiredY = currentY;
            if (dist <= flatRadius) {
                if (recessBed) {
                    roadDesignY[idx] = targetY;
                    hasRoadDesign[idx] = 1;
                    roadBedMask[idx] = 1;
                    float padBedY = targetY - 0.22f;
                    if (targetY >= -0.05f) {
                        padBedY = maxf(padBedY, -0.32f);
                    }
                    desiredY = padBedY;
                } else {
                    desiredY = targetY;
                }
            } else {
                if (recessBed && roadBedMask[idx] != 0) continue;
                const float ratio = (dist - flatRadius) / maxf(0.1f, blendWidth);
                const float blend = 0.5f * (1.0f + cosf_det(PI * clampf(ratio, 0.0f, 1.0f)));
                const float shoulderStartY = recessBed ? (targetY - 0.05f) : targetY;
                desiredY = lerpf(currentY, shoulderStartY, blend);
            }

            if (absf(desiredY - currentY) > 1e-4f) {
                heights[idx] = desiredY;
                modifiedCount++;
            }
        }
    }

    if (modifiedCount > 0) {
        computeVertexNormals();
    }
    return modifiedCount;
}

void TerrainKernel::applyGeographicPreset(int32_t presetMode) noexcept {
    if (!hasHeightfield || vertCount <= 0) return;

    const int32_t stride = segments + 1;
    const float half = size * 0.5f;
    const float step = size / static_cast<float>(maxi(1, segments));

    for (int32_t r = 0; r < stride; ++r) {
        const float vz = -half + static_cast<float>(r) * step;
        for (int32_t c = 0; c < stride; ++c) {
            const float vx = -half + static_cast<float>(c) * step;
            const int32_t idx = r * stride + c;
            const float oldY = heights[idx];
            float targetY = computeGeographicPresetElevationC(presetMode, vx, vz, size);

            if (protectedCircleCount > 0) {
                float maxWeight = 0.0f;
                float refY = oldY;
                for (int32_t p = 0; p < protectedCircleCount; ++p) {
                    const ProtectedCircle& pc = protectedCircles[p];
                    const float dx = vx - pc.x;
                    const float dz = vz - pc.z;
                    if (absf(dx) >= pc.outerR || absf(dz) >= pc.outerR) continue;
                    const float d = hypot2f(dx, dz);
                    if (d <= pc.innerR) {
                        maxWeight = 1.0f;
                        refY = pc.y;
                        break;
                    } else if (d < pc.outerR) {
                        const float ratio = (d - pc.innerR) / (pc.outerR - pc.innerR);
                        const float w = 0.5f * (1.0f + cosf_det(PI * ratio));
                        if (w > maxWeight) {
                            maxWeight = w;
                            refY = pc.y;
                        }
                    }
                }
                if (maxWeight > 0.0f) {
                    targetY = lerpf(targetY, refY, maxWeight);
                }
            }

            heights[idx] = targetY;
            hasRoadDesign[idx] = 0;
            roadBedMask[idx] = 0;
        }
    }

    computeVertexNormals();
}

void TerrainKernel::resetHealGeometry() noexcept {
    healRoadSegCount = 0;
    healRiverSegCount = 0;
    healLakeCount = 0;
}

int32_t TerrainKernel::addHealRoadSegment(
    float ax,
    float az,
    float bx,
    float bz,
    float corridorR
) noexcept {
    if (healRoadSegCount >= MAX_HEAL_ROAD_SEGS) return -1;
    const int32_t idx = healRoadSegCount++;
    healRoadSegs[idx] = {ax, az, bx, bz, corridorR};
    return idx;
}

int32_t TerrainKernel::addHealRiverSegment(float ax, float az, float bx, float bz) noexcept {
    if (healRiverSegCount >= MAX_HEAL_RIVER_SEGS) return -1;
    const int32_t idx = healRiverSegCount++;
    healRiverSegs[idx] = {ax, az, bx, bz};
    return idx;
}

int32_t TerrainKernel::addHealLake(float x, float z, float radius) noexcept {
    if (healLakeCount >= MAX_HEAL_LAKES) return -1;
    const int32_t idx = healLakeCount++;
    healLakes[idx] = {x, z, radius};
    return idx;
}

int32_t TerrainKernel::healLegacyRecessedRoadbeds() noexcept {
    if (!hasHeightfield || vertCount <= 0 || healRoadSegCount <= 0) return 0;

    auto distPtSegSq = [](float px, float pz, float ax, float az, float bx, float bz) noexcept -> float {
        const float dx = bx - ax;
        const float dz = bz - az;
        const float l2 = dx * dx + dz * dz;
        const float t = l2 > 1e-6f
            ? clampf(((px - ax) * dx + (pz - az) * dz) / l2, 0.0f, 1.0f)
            : 0.0f;
        const float cx = ax + dx * t;
        const float cz = az + dz * t;
        const float rx = px - cx;
        const float rz = pz - cz;
        return rx * rx + rz * rz;
    };

    auto isInsideAnyRoadCorridor = [&](float sx, float sz) noexcept -> bool {
        for (int32_t s = 0; s < healRoadSegCount; ++s) {
            const HealRoadSeg& seg = healRoadSegs[s];
            const float r = seg.corridorR + 2.0f;
            if (distPtSegSq(sx, sz, seg.ax, seg.az, seg.bx, seg.bz) <= r * r) {
                return true;
            }
        }
        return false;
    };

    static constexpr float dirs[8][2] = {
        { 1.0f,  0.0f},
        {-1.0f,  0.0f},
        { 0.0f,  1.0f},
        { 0.0f, -1.0f},
        { 0.707f,  0.707f},
        {-0.707f,  0.707f},
        { 0.707f, -0.707f},
        {-0.707f, -0.707f},
    };

    // Preserve original pre-heal terrain heights in `heights` while probing; write updates to `scratchHeights`
    for (int32_t i = 0; i < vertCount; ++i) {
        scratchHeights[i] = heights[i];
    }

    const int32_t stride = segments + 1;
    const float half = size * 0.5f;
    const float step = size / static_cast<float>(maxi(1, segments));
    int32_t healedCount = 0;

    for (int32_t r = 0; r < stride; ++r) {
        const float vz = -half + static_cast<float>(r) * step;
        for (int32_t c = 0; c < stride; ++c) {
            const int32_t idx = r * stride + c;
            if (idx >= vertCount) continue;

            const float y = heights[idx];
            if (y < -0.44f || y > -0.18f) continue;

            const float vx = -half + static_cast<float>(c) * step;

            bool nearRiverOrLake = false;
            for (int32_t lk = 0; lk < healLakeCount; ++lk) {
                const HealLake& lake = healLakes[lk];
                const float lx = vx - lake.x;
                const float lz = vz - lake.z;
                const float lim = lake.radius + 6.0f;
                if (lx * lx + lz * lz <= lim * lim) {
                    nearRiverOrLake = true;
                    break;
                }
            }
            if (!nearRiverOrLake) {
                for (int32_t rs = 0; rs < healRiverSegCount; ++rs) {
                    const HealRiverSeg& rseg = healRiverSegs[rs];
                    if (distPtSegSq(vx, vz, rseg.ax, rseg.az, rseg.bx, rseg.bz) <= 225.0f) {
                        nearRiverOrLake = true;
                        break;
                    }
                }
            }
            if (nearRiverOrLake) continue;

            float matchedCorridorR = -1.0f;
            for (int32_t s = 0; s < healRoadSegCount; ++s) {
                const HealRoadSeg& seg = healRoadSegs[s];
                if (distPtSegSq(vx, vz, seg.ax, seg.az, seg.bx, seg.bz) <= seg.corridorR * seg.corridorR) {
                    matchedCorridorR = seg.corridorR;
                    break;
                }
            }
            if (matchedCorridorR < 0.0f) continue;

            float drySum = 0.0f;
            int32_t dryCount = 0;
            bool hasWetBank = false;
            const float probeRadii[2] = {matchedCorridorR + 4.0f, matchedCorridorR + 14.0f};
            for (int32_t pr = 0; pr < 2; ++pr) {
                const float probeR = probeRadii[pr];
                for (int32_t d = 0; d < 8; ++d) {
                    const float sx = vx + dirs[d][0] * probeR;
                    const float sz = vz + dirs[d][1] * probeR;
                    if (isInsideAnyRoadCorridor(sx, sz)) continue;
                    const float sy = getHeightAt(sx, sz);
                    if (sy < -0.50f) {
                        hasWetBank = true;
                        break;
                    }
                    if (sy >= -0.05f) {
                        drySum += sy;
                        dryCount++;
                    }
                }
                if (hasWetBank || dryCount >= 2) break;
            }
            if (!hasWetBank && dryCount >= 2) {
                scratchHeights[idx] = maxf(0.0f, drySum / static_cast<float>(dryCount));
                healedCount++;
            }
        }
    }

    if (healedCount > 0) {
        for (int32_t i = 0; i < vertCount; ++i) {
            heights[i] = scratchHeights[i];
        }
        computeVertexNormals();
    }
    return healedCount;
}

} // namespace arscity::terrain
