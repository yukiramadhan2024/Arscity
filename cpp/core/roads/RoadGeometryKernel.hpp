#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::roads {

constexpr int32_t MAX_ROAD_SAMPLES = 1025; // Up to 1024 segments along one road edge
constexpr int32_t MAX_BRIDGE_SPANS = 64;

struct BridgeSpan {
    int32_t runStart = 0;
    int32_t runEnd = 0;
    float leftDeckY = 0.28f;
    float rightDeckY = 0.28f;
};

/**
 * Pure C++20 Road Geometry & Bridge Ramp Kernel (Zero-Allocation Flat Arena).
 * Computes cubic Bezier 1.25m centerline tessellation, C1 Hermite smoothstep
 * bridge & abutment ramp profiles, 5-point hillside floor clamping,
 * upward-only longitudinal smoothing, and flat Float32 carriageway ribbons.
 */
class RoadGeometryKernel {
public:
    // Inputs / scratch buffers
    float rawGroundY[MAX_ROAD_SAMPLES];
    float distances[MAX_ROAD_SAMPLES];
    float weightSum[MAX_ROAD_SAMPLES];
    float targetYSum[MAX_ROAD_SAMPLES];
    float rawMinRoadY[MAX_ROAD_SAMPLES];
    float smoothTmpY[MAX_ROAD_SAMPLES];
    BridgeSpan spans[MAX_BRIDGE_SPANS];

    // Bridge & ramp profile outputs
    float effectiveGroundY[MAX_ROAD_SAMPLES];
    int32_t isBridgeSample[MAX_ROAD_SAMPLES];
    int32_t isAbutmentSample[MAX_ROAD_SAMPLES];
    float rampBlendFactor[MAX_ROAD_SAMPLES];
    int32_t hasBridge = 0;
    int32_t sampleCount = 0;
    int32_t spanCount = 0;

    // Centerline & carriageway ribbon outputs
    float centerX[MAX_ROAD_SAMPLES];
    float centerZ[MAX_ROAD_SAMPLES];
    float roadBaseY[MAX_ROAD_SAMPLES];
    float tanX[MAX_ROAD_SAMPLES];
    float tanZ[MAX_ROAD_SAMPLES];
    float normX[MAX_ROAD_SAMPLES];
    float normZ[MAX_ROAD_SAMPLES];
    float ribbonPositions[MAX_ROAD_SAMPLES * 2 * 3];
    float ribbonUvs[MAX_ROAD_SAMPLES * 2 * 2];
    int32_t ribbonVertCount = 0;
    float totalArcLen = 0.0f;

    constexpr RoadGeometryKernel() noexcept = default;

    /**
     * Exact parity with RoadGeometryBuilder.computeBridgeAndRampProfile.
     * Reads rawGroundY[0..count-1] & distances[0..count-1]; returns 1 if bridge present.
     */
    int32_t computeBridgeAndRampProfile(
        int32_t count,
        float abutmentRampLengthM = 6.0f
    ) noexcept;

    /**
     * Full cubic Bezier centerline + Hermite bridge/ramp + 5-point hillside clamping
     * + 3-pass upward-only smoothing + flat carriageway ribbon tessellation.
     * Returns ribbon vertex count ((segments + 1) * 2).
     */
    int32_t tessellateCarriagewayRibbon(
        const arscity::terrain::TerrainKernel* terrain,
        float p0x, float p0z,
        float p1x, float p1z,
        float p2x, float p2z,
        float p3x, float p3z,
        float roadWidth,
        int32_t requestedSegments,
        float abutmentRampLengthM,
        int32_t hasStartJunction,
        float startJunctionY,
        int32_t hasEndJunction,
        float endJunctionY
    ) noexcept;
};

} // namespace arscity::roads
