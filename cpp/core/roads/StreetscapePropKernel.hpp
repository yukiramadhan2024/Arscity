#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::roads {

constexpr int32_t MAX_PROP_VERTS = 4096;
constexpr int32_t MAX_PROP_INDICES = 12288;
constexpr int32_t MAX_PROP_SAMPLES = 1024;
constexpr int32_t PROP_SUB_RANGES = 2;

enum PropTypeCode : int32_t {
    PROP_STREETLAMP_POLE = 0, // Malioboro curved luminaire arm + stepped flat hood (topY=5.24)
    PROP_BOLLARD_POST    = 1, // Range 0=post, Range 1=glow lens
    PROP_TEAK_BENCH      = 2, // Range 0=teak slats, Range 1=cast-iron legs
    PROP_CURB_PLANTER    = 3, // Range 0=concrete curb, Range 1=soil bed
    PROP_DIRECTIONAL_SIGN = 4, // Post + signboard
    PROP_BRT_SHELTER_FRAME = 5, // Transit shelter deck, pillars & cantilever roof
};

/**
 * Pure freestanding C++20 Streetscape Prop Geometry & Corridor Placement Kernel.
 * Generates low-poly shared prop geometries (with clean world-aligned UVs and 0 glowing cones)
 * and solves bilateral sidewalk prop placement along curved road samples.
 */
class StreetscapePropKernel {
public:
    float positions[MAX_PROP_VERTS * 3];
    float normals[MAX_PROP_VERTS * 3];
    float uvs[MAX_PROP_VERTS * 2];
    uint32_t indices[MAX_PROP_INDICES];

    // Road centerline sample inputs & placement outputs
    float sampleX[MAX_PROP_SAMPLES];
    float sampleY[MAX_PROP_SAMPLES];
    float sampleZ[MAX_PROP_SAMPLES];
    float sampleNormX[MAX_PROP_SAMPLES];
    float sampleNormZ[MAX_PROP_SAMPLES];
    float sampleDist[MAX_PROP_SAMPLES];
    uint8_t sampleIsBridge[MAX_PROP_SAMPLES];

    float outPlaceX[MAX_PROP_SAMPLES];
    float outPlaceY[MAX_PROP_SAMPLES];
    float outPlaceZ[MAX_PROP_SAMPLES];
    float outPlaceYaw[MAX_PROP_SAMPLES];
    int8_t outPlaceSide[MAX_PROP_SAMPLES];
    int32_t outPlaceCount = 0;

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[PROP_SUB_RANGES]{0, 0};
    int32_t rangeCount[PROP_SUB_RANGES]{0, 0};

    constexpr StreetscapePropKernel() noexcept = default;

    void reset() noexcept;
    int32_t buildPropGeometry(int32_t propType) noexcept;

    int32_t solveCorridorPlacements(
        int32_t sampleCount,
        float lateralOffset,
        float spacingM,
        float startClearance,
        float endClearance,
        float sidewalkStep,
        int32_t bilateral
    ) noexcept;

private:
    int32_t pushVertex(float px, float py, float pz, float nx, float ny, float nz, float u, float v) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    void appendBox(float w, float h, float d, float cx, float cy, float cz, float uvScale = 1.0f) noexcept;
    void appendCylinder(float rTop, float rBot, float h, int32_t segs, float cx, float cy, float cz) noexcept;
};

} // namespace arscity::roads
