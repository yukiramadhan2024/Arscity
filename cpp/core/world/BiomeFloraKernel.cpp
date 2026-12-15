#include "core/world/BiomeFloraKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void BiomeFloraKernel::reset() noexcept {
    roadCount = 0;
    roadCircleCount = 0;
    buildingCount = 0;
    lotCount = 0;
    riverCount = 0;
    treeCount = 0;
    outPalmsCount = 0;
    outLowlandCount = 0;
    outPinesCount = 0;
    outTotalCount = 0;
    treeGrid.clear(24.0f);
}

int32_t BiomeFloraKernel::addRoadSegment(
    float ax,
    float az,
    float bx,
    float bz,
    float exclRadius
) noexcept {
    if (roadCount >= MAX_FLORA_ROADS) return -1;
    const int32_t idx = roadCount++;
    roads[idx] = {ax, az, bx, bz, exclRadius};
    return idx;
}

int32_t BiomeFloraKernel::addRoadCircle(float x, float z, float radius) noexcept {
    if (roadCircleCount >= MAX_FLORA_ROAD_CIRCLES) return -1;
    const int32_t idx = roadCircleCount++;
    roadCircles[idx] = {x, z, radius};
    return idx;
}

int32_t BiomeFloraKernel::addBuilding(
    float x,
    float z,
    float width,
    float length,
    float rotationY
) noexcept {
    if (buildingCount >= MAX_FLORA_BUILDINGS) return -1;
    const float w = width > 0.1f ? width : 10.0f;
    const float l = length > 0.1f ? length : 10.0f;
    const float cosR = cosf_det(-rotationY);
    const float sinR = sinf_det(-rotationY);
    const int32_t idx = buildingCount++;
    buildings[idx] = {x, z, w * 0.5f + 2.5f, l * 0.5f + 2.5f, w * 0.5f, l * 0.5f, cosR, sinR};
    return idx;
}

int32_t BiomeFloraKernel::addLot(
    float x,
    float z,
    float width,
    float length,
    float rotationY
) noexcept {
    if (lotCount >= MAX_FLORA_LOTS) return -1;
    const float w = width > 0.1f ? width : 12.0f;
    const float l = length > 0.1f ? length : 12.0f;
    const int32_t idx = lotCount++;
    lots[idx] = {x, z, w * 0.5f + 1.0f, l * 0.5f + 1.0f, cosf_det(-rotationY), sinf_det(-rotationY)};
    return idx;
}

int32_t BiomeFloraKernel::addRiverSegment(
    float ax,
    float az,
    float bx,
    float bz,
    float halfWidth
) noexcept {
    if (riverCount >= MAX_FLORA_RIVERS) return -1;
    const int32_t idx = riverCount++;
    rivers[idx] = {ax, az, bx, bz, halfWidth};
    return idx;
}

void BiomeFloraKernel::insertTreeSpatial(float x, float z) noexcept {
    if (treeCount >= MAX_FLORA_TREES) return;
    const int32_t idx = treeCount++;
    treeX[idx] = x;
    treeZ[idx] = z;
    treeGrid.insert(idx, x, z);
}

int32_t BiomeFloraKernel::addExistingTree(float x, float z) noexcept {
    if (treeCount >= MAX_FLORA_TREES) return -1;
    const int32_t idx = treeCount;
    insertTreeSpatial(x, z);
    return idx;
}

float BiomeFloraKernel::hash2D(float x, float z, float salt) noexcept {
    const float h = sinf_det(x * 12.9898f + z * 78.233f + salt * 37.719f) * 43758.5453f;
    return h - floorf_fast(h);
}

float BiomeFloraKernel::distToSegment2D(
    float px,
    float pz,
    float ax,
    float az,
    float bx,
    float bz
) noexcept {
    const float dx = bx - ax;
    const float dz = bz - az;
    const float l2 = dx * dx + dz * dz;
    const float t = l2 > 1e-6f ? clampf(((px - ax) * dx + (pz - az) * dz) / l2, 0.0f, 1.0f) : 0.0f;
    return hypot2f(px - (ax + t * dx), pz - (az + t * dz));
}

void BiomeFloraKernel::getSlopeAndGradient(
    const terrain::TerrainKernel* terrain,
    float half,
    float x,
    float z,
    float& outGradX,
    float& outGradZ,
    float& outSlopeDeg
) const noexcept {
    constexpr float eps = 1.5f;
    const float hx1 = terrain->getHeightAt(minf(half, x + eps), z);
    const float hx0 = terrain->getHeightAt(maxf(-half, x - eps), z);
    const float hz1 = terrain->getHeightAt(x, minf(half, z + eps));
    const float hz0 = terrain->getHeightAt(x, maxf(-half, z - eps));
    outGradX = (hx1 - hx0) / (2.0f * eps);
    outGradZ = (hz1 - hz0) / (2.0f * eps);
    outSlopeDeg = atanf_det(hypot2f(outGradX, outGradZ)) * RAD_TO_DEG;
}

bool BiomeFloraKernel::isPointInLakeWater(
    const terrain::TerrainKernel* terrain,
    float x,
    float z,
    float y,
    float padding
) const noexcept {
    for (int32_t i = 0; i < terrain->lakeCount; ++i) {
        const terrain::LakeBasin& lake = terrain->lakes[i];
        if (hypot2f(x - lake.x, z - lake.z) <= lake.radius + padding) {
            if (y <= lake.waterLevelY + 0.15f) return true;
        }
    }
    return false;
}

bool BiomeFloraKernel::isPositionInRiverWater(float x, float z, float padding) const noexcept {
    for (int32_t i = 0; i < riverCount; ++i) {
        const FloraRoadSeg& r = rivers[i];
        const float minX = minf(r.ax, r.bx) - r.exclRadius - padding;
        const float maxX = maxf(r.ax, r.bx) + r.exclRadius + padding;
        if (x < minX || x > maxX) continue;
        const float minZ = minf(r.az, r.bz) - r.exclRadius - padding;
        const float maxZ = maxf(r.az, r.bz) + r.exclRadius + padding;
        if (z < minZ || z > maxZ) continue;
        if (distToSegment2D(x, z, r.ax, r.az, r.bx, r.bz) <= r.exclRadius + padding) {
            return true;
        }
    }
    return false;
}

bool BiomeFloraKernel::isForbiddenRoadOrBuilding(float x, float z) const noexcept {
    for (int32_t i = 0; i < roadCircleCount; ++i) {
        const FloraCircle& c = roadCircles[i];
        if (absf(x - c.x) > c.radius || absf(z - c.z) > c.radius) continue;
        if (hypot2f(x - c.x, z - c.z) <= c.radius) return true;
    }

    for (int32_t i = 0; i < roadCount; ++i) {
        const FloraRoadSeg& r = roads[i];
        const float minX = minf(r.ax, r.bx) - r.exclRadius;
        const float maxX = maxf(r.ax, r.bx) + r.exclRadius;
        if (x < minX || x > maxX) continue;
        const float minZ = minf(r.az, r.bz) - r.exclRadius;
        const float maxZ = maxf(r.az, r.bz) + r.exclRadius;
        if (z < minZ || z > maxZ) continue;
        if (distToSegment2D(x, z, r.ax, r.az, r.bx, r.bz) < r.exclRadius) {
            return true;
        }
    }

    for (int32_t i = 0; i < buildingCount; ++i) {
        const FloraBuildingBox& b = buildings[i];
        const float dx = x - b.x;
        const float dz = z - b.z;
        if (absf(dx) <= b.aabbHalfW && absf(dz) <= b.aabbHalfL) {
            return true;
        }
        const float lx = dx * b.cosR - dz * b.sinR;
        const float lz = dx * b.sinR + dz * b.cosR;
        if (absf(lx) <= b.obbHalfW && absf(lz) <= b.obbHalfL) {
            return true;
        }
    }

    for (int32_t i = 0; i < lotCount; ++i) {
        const FloraLotBox& l = lots[i];
        const float dx = x - l.x;
        const float dz = z - l.z;
        const float lx = dx * l.cosNegR - dz * l.sinNegR;
        const float lz = dx * l.sinNegR + dz * l.cosNegR;
        if (absf(lx) <= l.halfW && absf(lz) <= l.halfL) {
            return true;
        }
    }

    return false;
}

bool BiomeFloraKernel::isTooClose(float x, float z, float minDist) const noexcept {
    const float minDistSq = minDist * minDist;
    bool hit = false;
    treeGrid.queryRadius(x, z, minDist, [&](int32_t idx) noexcept -> bool {
        const float dx = x - treeX[idx];
        const float dz = z - treeZ[idx];
        if (dx * dx + dz * dz < minDistSq) {
            hit = true;
            return false;
        }
        return true;
    });
    return hit;
}

void BiomeFloraKernel::findWaterInfo(
    const terrain::TerrainKernel* terrain,
    float half,
    float x,
    float z,
    float& outDist,
    float& outDirX,
    float& outDirZ
) const noexcept {
    constexpr float checkRadii[6] = {3.0f, 6.0f, 9.0f, 12.0f, 15.0f, 17.5f};
    constexpr int32_t angleSteps = 12;
    outDist = 1e9f;
    outDirX = 0.0f;
    outDirZ = 1.0f;

    for (int32_t rIdx = 0; rIdx < 6; ++rIdx) {
        const float r = checkRadii[rIdx];
        for (int32_t a = 0; a < angleSteps; ++a) {
            const float theta = (static_cast<float>(a) / static_cast<float>(angleSteps)) * TWO_PI;
            const float cosT = cosf_det(theta);
            const float sinT = sinf_det(theta);
            const float wx = x + cosT * r;
            const float wz = z + sinT * r;
            if (wx < -half || wx > half || wz < -half || wz > half) continue;
            const float wy = terrain->getHeightAt(wx, wz);
            if (wy < 0.25f || isPointInLakeWater(terrain, wx, wz, wy, 0.0f) || isPositionInRiverWater(wx, wz, 0.0f)) {
                if (r < outDist) {
                    outDist = r;
                    outDirX = cosT;
                    outDirZ = sinT;
                }
            }
        }
        if (outDist < 1e8f) break;
    }
}

int32_t BiomeFloraKernel::populateRegion(
    const terrain::TerrainKernel* terrain,
    float minXIn,
    float maxXIn,
    float minZIn,
    float maxZIn
) noexcept {
    outPalmsCount = 0;
    outLowlandCount = 0;
    outPinesCount = 0;
    outTotalCount = 0;

    if (!terrain || !terrain->hasHeightfield) return 0;

    const float half = (terrain->size > 10.0f ? terrain->size : 400.0f) * 0.5f;
    const float minX = maxf(-half + 3.0f, minXIn);
    const float maxX = minf( half - 3.0f, maxXIn);
    const float minZ = maxf(-half + 3.0f, minZIn);
    const float maxZ = minf( half - 3.0f, maxZIn);
    if (minX >= maxX || minZ >= maxZ) return 0;

    // 1. Pre-scan region to check water adjacency & sloped highland existence
    bool hasWaterNearRegion = false;
    bool hasSlopedHighlandInBounds = false;
    constexpr float scanStep = 6.0f;
    const float scanMinZ = maxf(-half, minZ - 18.0f);
    const float scanMaxZ = minf( half, maxZ + 18.0f);
    const float scanMinX = maxf(-half, minX - 18.0f);
    const float scanMaxX = minf( half, maxX + 18.0f);

    for (float sz = scanMinZ; sz <= scanMaxZ + 1e-4f; sz += scanStep) {
        for (float sx = scanMinX; sx <= scanMaxX + 1e-4f; sx += scanStep) {
            const float sy = terrain->getHeightAt(sx, sz);
            if (sy < 0.25f || isPointInLakeWater(terrain, sx, sz, sy, 0.0f)) {
                hasWaterNearRegion = true;
            }
            if (!hasSlopedHighlandInBounds && sx >= minX && sx <= maxX && sz >= minZ && sz <= maxZ && sy > 14.0f && sy <= 42.0f) {
                float gx = 0.0f, gz = 0.0f, slopeDeg = 0.0f;
                getSlopeAndGradient(terrain, half, sx, sz, gx, gz, slopeDeg);
                if (slopeDeg >= 6.0f && slopeDeg <= 33.0f) {
                    hasSlopedHighlandInBounds = true;
                }
            }
        }
    }

    constexpr float step = 4.25f;
    for (float gz = minZ; gz <= maxZ + 1e-4f; gz += step) {
        for (float gx = minX; gx <= maxX + 1e-4f; gx += step) {
            if (outTotalCount >= MAX_FLORA_OUTPUT) break;

            const float jx = (hash2D(gx, gz, 1.0f) - 0.5f) * 2.4f;
            const float jz = (hash2D(gx, gz, 2.0f) - 0.5f) * 2.4f;
            const float x = clampf(gx + jx, minX, maxX);
            const float z = clampf(gz + jz, minZ, maxZ);

            const float y = terrain->getHeightAt(x, z);
            if (y < 0.25f) continue;
            if (isPointInLakeWater(terrain, x, z, y, 1.5f)) continue;
            if (isPositionInRiverWater(x, z, 1.5f)) continue;

            float gradX = 0.0f, gradZ = 0.0f, slopeDeg = 0.0f;
            getSlopeAndGradient(terrain, half, x, z, gradX, gradZ, slopeDeg);
            if (slopeDeg > 34.0f) continue;
            if (isForbiddenRoadOrBuilding(x, z)) continue;

            // Zone A: Coastal Sandy Beach Belt (0.25m..1.65m, slope < 20 deg, distToWater < 18m)
            if (y >= 0.25f && y <= 1.65f && slopeDeg < 20.0f) {
                if (hasWaterNearRegion) {
                    float waterDist = 1e9f, waterDirX = 0.0f, waterDirZ = 1.0f;
                    findWaterInfo(terrain, half, x, z, waterDist, waterDirX, waterDirZ);
                    if (waterDist < 18.0f && !isTooClose(x, z, 8.5f)) {
                        const float gradLen = hypot2f(gradX, gradZ);
                        const float rotY = gradLen > 1e-4f
                            ? atan2f_det(-gradX, -gradZ)
                            : atan2f_det(waterDirX, waterDirZ);
                        const float scale = 0.90f + hash2D(gx, gz, 3.0f) * 0.25f;

                        const int32_t outIdx = outTotalCount++;
                        outX[outIdx] = x;
                        outY[outIdx] = y;
                        outZ[outIdx] = z;
                        outRotY[outIdx] = rotY;
                        outScale[outIdx] = scale;
                        outSpecies[outIdx] = FLORA_COCONUT_PALM;
                        outPalmsCount++;
                        insertTreeSpatial(x, z);
                    }
                }
                continue;
            }

            // Zone B: Highland Mountain Slope Belt (14.0m < y <= 42.0m, 6..33 deg)
            if (y > 14.0f && y <= 42.0f) {
                const bool validSlope = hasSlopedHighlandInBounds
                    ? (slopeDeg >= 6.0f && slopeDeg <= 33.0f)
                    : (slopeDeg <= 33.0f);
                if (validSlope && !isTooClose(x, z, 9.5f)) {
                    const float scale = 0.85f + hash2D(gx, gz, 4.0f) * 0.40f;
                    const float rotY = hash2D(gx, gz, 5.0f) * TWO_PI;

                    const int32_t outIdx = outTotalCount++;
                    outX[outIdx] = x;
                    outY[outIdx] = y;
                    outZ[outIdx] = z;
                    outRotY[outIdx] = rotY;
                    outScale[outIdx] = scale;
                    outSpecies[outIdx] = FLORA_HIGHLAND_PINE;
                    outPinesCount++;
                    insertTreeSpatial(x, z);
                }
                continue;
            }

            // Zone C: Lowland Tropical Plain Belt (1.65m < y <= 14.0m, slope < 22 deg) - sparse
            if (y > 1.65f && y <= 14.0f && slopeDeg < 22.0f) {
                if (hash2D(gx, gz, 6.0f) < 0.18f && !isTooClose(x, z, 22.0f)) {
                    const uint8_t species = hash2D(gx, gz, 7.0f) < 0.5f ? FLORA_RAIN_TREE : FLORA_TABEBUIA;
                    const float scale = 0.90f + hash2D(gx, gz, 8.0f) * 0.25f;
                    const float rotY = hash2D(gx, gz, 9.0f) * TWO_PI;

                    const int32_t outIdx = outTotalCount++;
                    outX[outIdx] = x;
                    outY[outIdx] = y;
                    outZ[outIdx] = z;
                    outRotY[outIdx] = rotY;
                    outScale[outIdx] = scale;
                    outSpecies[outIdx] = species;
                    outLowlandCount++;
                    insertTreeSpatial(x, z);
                }
            }
        }
        if (outTotalCount >= MAX_FLORA_OUTPUT) break;
    }

    return outTotalCount;
}

} // namespace arscity::world
