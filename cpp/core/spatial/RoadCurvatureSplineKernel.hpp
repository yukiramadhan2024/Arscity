#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::spatial {

constexpr int32_t MAX_SPLINE_CTRL = 64;
constexpr int32_t MAX_SPLINE_SAMPLES = 512;

/**
 * Pure freestanding C++20 Road Centerline Curvature, Parabolic Hill Grade & Intersection Fillet Kernel.
 * Evaluates Catmull-Rom road centerlines with uniform arc-length resampling, unit tangent/normal
 * frames, signed curvature & minimum turning radius, superelevation banking angle, parabolic hill-crest
 * smoothing anchored on TerrainKernel, and intersection circular curb fillet geometry.
 */
class RoadCurvatureSplineKernel {
public:
    // Input control points
    float ctrlX[MAX_SPLINE_CTRL];
    float ctrlZ[MAX_SPLINE_CTRL];
    int32_t ctrlCount = 0;

    // Resampled uniform arc-length output frames
    float outX[MAX_SPLINE_SAMPLES];
    float outY[MAX_SPLINE_SAMPLES];
    float outZ[MAX_SPLINE_SAMPLES];
    float outTanX[MAX_SPLINE_SAMPLES];
    float outTanZ[MAX_SPLINE_SAMPLES];
    float outNormX[MAX_SPLINE_SAMPLES];
    float outNormZ[MAX_SPLINE_SAMPLES];
    float outArcDist[MAX_SPLINE_SAMPLES];
    float outCurvature[MAX_SPLINE_SAMPLES];
    float outBankRad[MAX_SPLINE_SAMPLES];

    int32_t outSampleCount = 0;
    float outTotalLength = 0.0f;
    float outMinTurnRadius = 1e6f;
    float outMaxSlopePct = 0.0f;

    // Intersection circular curb fillet outputs
    float outFilletCx = 0.0f, outFilletCz = 0.0f;
    float outFilletAx = 0.0f, outFilletAz = 0.0f;
    float outFilletBx = 0.0f, outFilletBz = 0.0f;
    float outFilletSweepRad = 0.0f;

    constexpr RoadCurvatureSplineKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Evaluates centripetal/uniform Catmull-Rom centerline across `ctrlCount` points into
     * `sampleCount` arc-length samples with parabolic vertical smoothing and TerrainKernel grounding.
     */
    int32_t sampleRoadSpline(
        int32_t sampleCount,
        float bridgeDeckLiftY,
        const arscity::terrain::TerrainKernel* terrain
    ) noexcept;

    /**
     * Solves tangent fillet circle center `(cx, cz)` and trim tangent points `(ax, az), (bx, bz)`
     * connecting two meeting road rays `(corner -> dirA)` and `(corner -> dirB)` with curb radius `filletRadius`.
     * Returns 1 on valid fillet, 0 if nearly collinear.
     */
    int32_t solveIntersectionFillet(
        float cornerX, float cornerZ,
        float dirAx, float dirAz,
        float dirBx, float dirBz,
        float filletRadius
    ) noexcept;
};

} // namespace arscity::spatial
