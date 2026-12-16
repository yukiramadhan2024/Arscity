#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::spatial {

constexpr int32_t MAX_SNAP_EDGES = 1024;
constexpr int32_t MAX_SNAP_OBBS = 512;

/**
 * Pure freestanding C++20 3D Interaction Raycast, Magnetic Road/Lot Snap & 2D SAT OBB Kernel.
 * Resolves ray-to-groundplane hits, ray-to-OBB slab intersections, gizmo axis drag deltas,
 * magnetic road-edge snapping with parallel yaw alignment, and Separating Axis Theorem (SAT)
 * oriented bounding-box overlap detection across 512 placed structures.
 */
class SnapGizmoRayKernel {
public:
    // Snap edge segments (roads & lot frontage lines)
    float edgeAx[MAX_SNAP_EDGES], edgeAz[MAX_SNAP_EDGES];
    float edgeBx[MAX_SNAP_EDGES], edgeBz[MAX_SNAP_EDGES];
    float edgeHalfW[MAX_SNAP_EDGES];
    int32_t edgeCount = 0;

    // Placed obstacle OBBs for SAT non-overlap checks
    float obbCx[MAX_SNAP_OBBS], obbCz[MAX_SNAP_OBBS];
    float obbHalfW[MAX_SNAP_OBBS], obbHalfD[MAX_SNAP_OBBS];
    float obbYaw[MAX_SNAP_OBBS];
    int32_t obbCount = 0;

    // Outputs
    float outHitX = 0.0f, outHitY = 0.0f, outHitZ = 0.0f;
    float outHitDist = 0.0f;
    float outSnappedX = 0.0f, outSnappedZ = 0.0f, outSnappedYaw = 0.0f;
    int32_t outDidSnap = 0;
    int32_t outNearestEdgeIdx = -1;
    float outGizmoDelta = 0.0f;
    float outGizmoAngle = 0.0f;
    int32_t outSatCollided = 0;
    int32_t outSatOverlapIdx = -1;

    constexpr SnapGizmoRayKernel() noexcept = default;

    void reset() noexcept;

    int32_t addSnapEdge(float ax, float az, float bx, float bz, float halfW) noexcept;
    int32_t addPlacedObb(float cx, float cz, float halfW, float halfD, float yaw) noexcept;

    int32_t intersectRayPlaneY(
        float origX, float origY, float origZ,
        float dirX, float dirY, float dirZ,
        float planeY
    ) noexcept;

    int32_t intersectRayObb3D(
        float origX, float origY, float origZ,
        float dirX, float dirY, float dirZ,
        float boxCx, float boxCy, float boxCz,
        float halfW, float halfH, float halfD, float yaw
    ) noexcept;

    /**
     * Snaps candidate `(candX, candZ)` toward nearest registered road/lot edge offset by
     * `edgeHalfW + setbackM` when within `snapThresholdM`, aligning `outSnappedYaw` parallel to street!
     * Also tests 2D SAT non-overlap against all placed OBBs.
     */
    int32_t solveMagneticSnapAndSat(
        float candX, float candZ, float candYaw,
        float candHalfW, float candHalfD,
        float setbackM, float snapThresholdM, float gridStepM
    ) noexcept;

    /**
     * Exact 2D Separating Axis Theorem check between two oriented rectangles. Returns 1 if overlapping.
     */
    static int32_t testObbOverlap2D(
        float cx0, float cz0, float hw0, float hd0, float yaw0,
        float cx1, float cz1, float hw1, float hd1, float yaw1,
        float marginM
    ) noexcept;
};

} // namespace arscity::spatial
