#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::zoning {

constexpr int32_t MAX_DIST_POLY = 64;
constexpr int32_t MAX_DIST_ROADS = 128;
constexpr int32_t MAX_DIST_LOTS = 512;
constexpr int32_t MAX_DIST_FENCES = 1024;

enum DistrictPatternMode : int32_t {
    PATTERN_GRID       = 0, // 0 cul-de-sacs
    PATTERN_CURVY      = 1, // Sinusoidal internal street, 0 cul-de-sacs
    PATTERN_CUL_DE_SAC = 2, // Strictly at most 1 turnaround bulb (radius = 7.5m)
    PATTERN_SUPERBLOCK = 3, // Perimeter road ring + central green park + pedestrian paths
};

enum DistrictDensityMode : int32_t {
    DENSITY_COMPACT  = 0, // 7 - 9m parcel frontage
    DENSITY_ROOMY    = 1, // 12 - 15m parcel frontage
    DENSITY_SPACIOUS = 2, // 18 - 24m parcel frontage
};

enum ParkingPolicyModeC : int32_t {
    PARKING_NONE     = 0, // Pure green yard
    PARKING_STANDARD = 1, // Private carport apron
    PARKING_GENEROUS = 2, // Shared parking pocket
};

/**
 * Pure freestanding C++20 Urban District Parametric Subdivision Kernel.
 * Clips internal roads against arbitrary concave/irregular L-shaped district polygons,
 * packs contiguous lots by density & parking policy, enforces max-1 cul-de-sac invariants,
 * and deduplicates shared perimeter fence segments within 0.35m tolerance.
 */
class DistrictSubdivisionKernel {
public:
    // Polygon XZ boundary vertices
    float polyX[MAX_DIST_POLY];
    float polyZ[MAX_DIST_POLY];

    // Clipped internal road segments
    float roadAx[MAX_DIST_ROADS], roadAz[MAX_DIST_ROADS];
    float roadBx[MAX_DIST_ROADS], roadBz[MAX_DIST_ROADS];
    uint8_t roadIsPedestrian[MAX_DIST_ROADS];
    int32_t outRoadCount = 0;
    int32_t outCulDeSacCount = 0;
    float outCulDeSacX = 0.0f;
    float outCulDeSacZ = 0.0f;
    float outCulDeSacRadius = 7.5f;

    // Subdivided parcels
    float lotCx[MAX_DIST_LOTS], lotCz[MAX_DIST_LOTS];
    float lotW[MAX_DIST_LOTS], lotD[MAX_DIST_LOTS], lotYaw[MAX_DIST_LOTS];
    float lotKdbPct[MAX_DIST_LOTS], lotKdhPct[MAX_DIST_LOTS], lotParkAreaM2[MAX_DIST_LOTS];
    int32_t outLotCount = 0;

    // Deduplicated perimeter fence segments
    float fenceAx[MAX_DIST_FENCES], fenceAz[MAX_DIST_FENCES];
    float fenceBx[MAX_DIST_FENCES], fenceBz[MAX_DIST_FENCES];
    int32_t outFenceCount = 0;

    // Superblock park center
    float outParkCx = 0.0f, outParkCz = 0.0f, outParkRadius = 0.0f;

    constexpr DistrictSubdivisionKernel() noexcept = default;

    void reset() noexcept;

    int32_t pointInPolygon(float px, float pz, int32_t polyVerts) const noexcept;

    /**
     * Subdivides polygon `[0..polyVerts)` into clipped roads, contiguous lots,
     * parking areas, and deduplicated fence lines. Returns `outLotCount`.
     */
    int32_t subdivideDistrict(
        int32_t polyVerts,
        int32_t patternMode,
        int32_t densityMode,
        int32_t parkingPolicy,
        float roadWidth
    ) noexcept;

private:
    void addRoadSegment(float ax, float az, float bx, float bz, uint8_t isPed) noexcept;
    void addDeduplicatedFence(float ax, float az, float bx, float bz) noexcept;
    void emitLotsAlongRoad(
        float ax, float az, float bx, float bz,
        int32_t polyVerts, float halfRoadW, float frontage, float depth,
        float kdbTarget, float kdhTarget, float parkArea
    ) noexcept;
};

} // namespace arscity::zoning
