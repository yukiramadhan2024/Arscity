#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::world {

constexpr int32_t MAX_GEN_ROADS = 128;

enum MapGenPatternCode : int32_t {
    MAPGEN_BLANK_CANVAS       = 0,
    MAPGEN_MALIOBORO_HERITAGE = 1,
    MAPGEN_MODERN_GRID        = 2,
    MAPGEN_RADIAL_BOULEVARD   = 3,
    MAPGEN_WATERFRONT_COAST   = 4,
};

enum TerrainContourStyle : int32_t {
    CONTOUR_FLAT_PLAIN   = 0,
    CONTOUR_RIVER_VALLEY = 1,
    CONTOUR_HILLS_ERODED = 2,
    CONTOUR_ISLAND_CREST = 3,
};

/**
 * Pure freestanding C++20 Procedural Map Layout & Hydraulic Erosion Terrain Kernel.
 * Synthesizes Ridged-Multifractal mountains, runs particle-based Hydraulic Erosion droplets
 * directly onto TerrainKernel heightfields without heap allocations, smooths coastal beaches,
 * and generates Nusantara Heritage (Malioboro Axis), Grid, Radial, or Waterfront road graphs.
 */
class ProceduralMapGeneratorKernel {
public:
    // Emitted procedural road network skeleton
    float roadAx[MAX_GEN_ROADS], roadAz[MAX_GEN_ROADS];
    float roadBx[MAX_GEN_ROADS], roadBz[MAX_GEN_ROADS];
    int32_t roadTypeCode[MAX_GEN_ROADS]; // 0=arterial, 1=collector, 2=local, 3=pedestrian
    int32_t outRoadCount = 0;

    // River polyline points
    static constexpr int32_t MAX_RIVER_PTS = 32;
    float riverX[MAX_RIVER_PTS], riverZ[MAX_RIVER_PTS];
    int32_t outRiverPointCount = 0;

    // Terrain synthesis stats
    float outMinHeight = 0.0f;
    float outMaxHeight = 0.0f;
    float outMeanSlopeDeg = 0.0f;
    float outErodedSedimentTotal = 0.0f;

    constexpr ProceduralMapGeneratorKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates contour heightfield (`contourStyle`) onto `terrain` and runs `erosionDroplets`
     * physical rain-droplet hydraulic erosion iterations for realistic mountain gullies & valleys.
     */
    int32_t generateAndErodeTerrain(
        arscity::terrain::TerrainKernel* terrain,
        int32_t contourStyle,
        int32_t erosionDroplets,
        uint32_t seed
    ) noexcept;

    /**
     * Synthesizes road network & river layout skeleton (`MAPGEN_*`) cleanly inside `[-mapSize/2, +mapSize/2]`.
     * Returns emitted road segment count.
     */
    int32_t generateUrbanSkeleton(
        int32_t patternCode,
        float mapSize,
        int32_t riverMode,
        uint32_t seed
    ) noexcept;

private:
    static float valNoise2D(float x, float z, uint32_t seed) noexcept;
    static float fbmNoise(float x, float z, int32_t octaves, uint32_t seed) noexcept;
    static float ridgedMultifractal(float x, float z, int32_t octaves, uint32_t seed) noexcept;
    void addRoad(float ax, float az, float bx, float bz, int32_t rType) noexcept;
};

} // namespace arscity::world
