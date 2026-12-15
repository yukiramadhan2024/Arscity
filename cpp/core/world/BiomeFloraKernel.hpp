#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::world {

constexpr int32_t MAX_FLORA_ROADS = 2048;
constexpr int32_t MAX_FLORA_ROAD_CIRCLES = 1024;
constexpr int32_t MAX_FLORA_BUILDINGS = 1024;
constexpr int32_t MAX_FLORA_LOTS = 1024;
constexpr int32_t MAX_FLORA_RIVERS = 1024;
constexpr int32_t MAX_FLORA_TREES = 8192;
constexpr int32_t MAX_FLORA_OUTPUT = 6144;

enum FloraSpeciesCode : uint8_t {
    FLORA_COCONUT_PALM = 0,
    FLORA_HIGHLAND_PINE = 1,
    FLORA_RAIN_TREE = 2,
    FLORA_TABEBUIA = 3,
};

struct FloraRoadSeg {
    float ax = 0.0f;
    float az = 0.0f;
    float bx = 0.0f;
    float bz = 0.0f;
    float exclRadius = 6.2f;
};

struct FloraCircle {
    float x = 0.0f;
    float z = 0.0f;
    float radius = 0.0f;
};

struct FloraBuildingBox {
    float x = 0.0f;
    float z = 0.0f;
    float aabbHalfW = 7.5f;
    float aabbHalfL = 7.5f;
    float obbHalfW = 5.0f;
    float obbHalfL = 5.0f;
    float cosR = 1.0f;
    float sinR = 0.0f;
};

struct FloraLotBox {
    float x = 0.0f;
    float z = 0.0f;
    float halfW = 7.0f;
    float halfL = 7.0f;
    float cosNegR = 1.0f;
    float sinNegR = 0.0f;
};

/**
 * Pure C++20 Auto-Biome Flora Spawner Kernel (Zero-Allocation Flat Arena + SpatialHash).
 * Evaluates coastal beach coconut palms (leaning toward water), lowland shade trees,
 * highland mountain pines, and strict exclusion masks (water, cliffs, roads, buildings, lots).
 */
class BiomeFloraKernel {
public:
    FloraRoadSeg roads[MAX_FLORA_ROADS];
    FloraCircle roadCircles[MAX_FLORA_ROAD_CIRCLES];
    FloraBuildingBox buildings[MAX_FLORA_BUILDINGS];
    FloraLotBox lots[MAX_FLORA_LOTS];
    FloraRoadSeg rivers[MAX_FLORA_RIVERS];

    float treeX[MAX_FLORA_TREES];
    float treeZ[MAX_FLORA_TREES];

    int32_t roadCount = 0;
    int32_t roadCircleCount = 0;
    int32_t buildingCount = 0;
    int32_t lotCount = 0;
    int32_t riverCount = 0;
    int32_t treeCount = 0;

    spatial::SpatialHashGrid<MAX_FLORA_TREES, 2048> treeGrid;

    // Flat output buffers directly readable by JS zero-copy
    float outX[MAX_FLORA_OUTPUT];
    float outY[MAX_FLORA_OUTPUT];
    float outZ[MAX_FLORA_OUTPUT];
    float outRotY[MAX_FLORA_OUTPUT];
    float outScale[MAX_FLORA_OUTPUT];
    uint8_t outSpecies[MAX_FLORA_OUTPUT];

    int32_t outPalmsCount = 0;
    int32_t outLowlandCount = 0;
    int32_t outPinesCount = 0;
    int32_t outTotalCount = 0;

    constexpr BiomeFloraKernel() noexcept = default;

    void reset() noexcept;
    int32_t addRoadSegment(float ax, float az, float bx, float bz, float exclRadius) noexcept;
    int32_t addRoadCircle(float x, float z, float radius) noexcept;
    int32_t addBuilding(
        float x,
        float z,
        float width,
        float length,
        float rotationY
    ) noexcept;
    int32_t addLot(
        float x,
        float z,
        float width,
        float length,
        float rotationY
    ) noexcept;
    int32_t addRiverSegment(float ax, float az, float bx, float bz, float halfWidth) noexcept;
    int32_t addExistingTree(float x, float z) noexcept;

    int32_t populateRegion(
        const terrain::TerrainKernel* terrain,
        float minX,
        float maxX,
        float minZ,
        float maxZ
    ) noexcept;

private:
    static float hash2D(float x, float z, float salt) noexcept;
    static float distToSegment2D(float px, float pz, float ax, float az, float bx, float bz) noexcept;

    void getSlopeAndGradient(
        const terrain::TerrainKernel* terrain,
        float half,
        float x,
        float z,
        float& outGradX,
        float& outGradZ,
        float& outSlopeDeg
    ) const noexcept;

    bool isPointInLakeWater(
        const terrain::TerrainKernel* terrain,
        float x,
        float z,
        float y,
        float padding
    ) const noexcept;

    bool isPositionInRiverWater(float x, float z, float padding) const noexcept;
    bool isForbiddenRoadOrBuilding(float x, float z) const noexcept;
    bool isTooClose(float x, float z, float minDist) const noexcept;
    void insertTreeSpatial(float x, float z) noexcept;

    void findWaterInfo(
        const terrain::TerrainKernel* terrain,
        float half,
        float x,
        float z,
        float& outDist,
        float& outDirX,
        float& outDirZ
    ) const noexcept;
};

} // namespace arscity::world
