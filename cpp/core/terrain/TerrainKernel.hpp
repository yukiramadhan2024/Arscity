#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::terrain {

constexpr int32_t MAX_GRID_SEGMENTS = 320;
constexpr int32_t MAX_GRID_STRIDE = MAX_GRID_SEGMENTS + 1;
constexpr int32_t MAX_TERRAIN_VERTS = MAX_GRID_STRIDE * MAX_GRID_STRIDE; // 103,041 vertices (supports 1200m 320x320)
constexpr int32_t MAX_LAKE_BASINS = 32;
constexpr int32_t MAX_ROAD_GRADE_SEGS = 2048;
constexpr int32_t MAX_PROTECTED_CIRCLES = 1024;
constexpr int32_t MAX_HEAL_ROAD_SEGS = 4096;
constexpr int32_t MAX_HEAL_RIVER_SEGS = 2048;
constexpr int32_t MAX_HEAL_LAKES = 64;

struct HealRoadSeg {
    float ax = 0.0f;
    float az = 0.0f;
    float bx = 0.0f;
    float bz = 0.0f;
    float corridorR = 0.0f;
};

struct HealRiverSeg {
    float ax = 0.0f;
    float az = 0.0f;
    float bx = 0.0f;
    float bz = 0.0f;
};

struct HealLake {
    float x = 0.0f;
    float z = 0.0f;
    float radius = 0.0f;
};

struct LakeBasin {
    float x = 0.0f;
    float z = 0.0f;
    float radius = 0.0f;
    float waterLevelY = 0.0f;
};

struct RoadGradeSeg {
    float ax = 0.0f;
    float az = 0.0f;
    float ay = 0.0f;
    float bx = 0.0f;
    float bz = 0.0f;
    float by = 0.0f;
};

struct ProtectedCircle {
    float x = 0.0f;
    float z = 0.0f;
    float innerR = 0.0f;
    float outerR = 0.0f;
    float y = 0.0f;
};

enum SculptBrushMode : int32_t {
    BRUSH_RAISE = 0,
    BRUSH_LOWER = 1,
    BRUSH_FLATTEN = 2,
    BRUSH_SMOOTH = 3,
    BRUSH_MOUNTAIN = 4,
    BRUSH_LAKE = 5,
    BRUSH_BEACH = 6,
    BRUSH_ISLAND = 7,
    BRUSH_RIVER = 8,
};

/**
 * Pure C++20 Terrain & Biome Heightfield Kernel (Zero-Allocation Flat Arena).
 * Handles continuous bilinear elevation queries, vertex normals, 2-pass chamfer coastal
 * biome vertex coloring, interactive sculpting brushes, road corridor grading,
 * geographic preset generation, and lossless bilinear map expansion.
 */
class TerrainKernel {
public:
    float size = 400.0f;
    int32_t segments = 64;
    int32_t vertCount = 0;
    int32_t lakeCount = 0;
    int32_t roadSegCount = 0;
    int32_t protectedCircleCount = 0;
    int32_t healRoadSegCount = 0;
    int32_t healRiverSegCount = 0;
    int32_t healLakeCount = 0;
    bool hasHeightfield = false;

    // Flat zero-copy buffers directly readable by Three.js BufferAttribute Float32Array views
    float heights[MAX_TERRAIN_VERTS];
    float normals[MAX_TERRAIN_VERTS * 3];
    float colors[MAX_TERRAIN_VERTS * 3];
    float roadDesignY[MAX_TERRAIN_VERTS];
    uint8_t hasRoadDesign[MAX_TERRAIN_VERTS];
    uint8_t roadBedMask[MAX_TERRAIN_VERTS];

    // Internal scratch buffers (zero heap alloc)
    float scratchHeights[MAX_TERRAIN_VERTS];
    int32_t chamferDist[MAX_TERRAIN_VERTS];
    LakeBasin lakes[MAX_LAKE_BASINS];
    RoadGradeSeg roadSegs[MAX_ROAD_GRADE_SEGS];
    ProtectedCircle protectedCircles[MAX_PROTECTED_CIRCLES];
    HealRoadSeg healRoadSegs[MAX_HEAL_ROAD_SEGS];
    HealRiverSeg healRiverSegs[MAX_HEAL_RIVER_SEGS];
    HealLake healLakes[MAX_HEAL_LAKES];

    constexpr TerrainKernel() noexcept = default;

    void configure(float worldSize, int32_t gridSegments) noexcept;
    void clearLakes() noexcept { lakeCount = 0; }
    bool addLake(float x, float z, float radius, float waterLevelY) noexcept;

    void clearRoadBedMask() noexcept;
    void setRoadDesignEntry(int32_t idx, float designY, uint8_t isBed) noexcept;
    void resetRoadGradeSegments() noexcept { roadSegCount = 0; }
    int32_t addRoadGradeSegment(float ax, float az, float ay, float bx, float bz, float by) noexcept;
    int32_t gradeRoadCorridor(float halfWidth, float shoulderWidth) noexcept;
    int32_t gradeCircularPad(
        float cx,
        float cz,
        float targetY,
        float flatRadius,
        float blendWidth,
        bool recessBed
    ) noexcept;

    void resetProtectedCircles() noexcept { protectedCircleCount = 0; }
    int32_t addProtectedCircle(float x, float z, float innerR, float outerR, float y) noexcept;
    void applyGeographicPreset(int32_t presetMode) noexcept;

    void resetHealGeometry() noexcept;
    int32_t addHealRoadSegment(float ax, float az, float bx, float bz, float corridorR) noexcept;
    int32_t addHealRiverSegment(float ax, float az, float bx, float bz) noexcept;
    int32_t addHealLake(float x, float z, float radius) noexcept;
    int32_t healLegacyRecessedRoadbeds() noexcept;

    float getHeightAt(float x, float z) const noexcept;
    float getDesignHeightAt(float x, float z) const noexcept;
    float getMaxDesignOrPhysHeightAt(float x, float z) const noexcept;
    void computeVertexNormals() noexcept;
    void updateBiomeColors(bool isCoastalPreset) noexcept;
    void applySculptBrush(
        int32_t mode,
        float centerX,
        float centerZ,
        float radius,
        float strength,
        float targetHeight
    ) noexcept;
    void expandMapBoundsBilinear(
        float oldSize,
        int32_t oldSegments,
        float newSize,
        int32_t newSegments,
        int32_t presetMode,
        float centerBefore
    ) noexcept;
};

} // namespace arscity::terrain
