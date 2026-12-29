#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::physics {

constexpr int32_t MAX_COLLISION_BODIES = 4096;
constexpr int32_t MAX_COLLISION_HITS = 256;
constexpr int32_t MAX_COLLISION_QUERIES = 1024;
constexpr int32_t COLLISION_GRID_TABLE = 4096; // Power of 2
constexpr int32_t COLLISION_MAX_GRID_NODES = 16384;
constexpr int32_t COLLISION_MAX_LARGE_BODIES = 256;

constexpr uint8_t COLLIDER_KIND_AABB = 0;
constexpr uint8_t COLLIDER_KIND_OBB = 1;

constexpr uint32_t COLLISION_LAYER_BUILDING   = 1u << 0;
constexpr uint32_t COLLISION_LAYER_VEHICLE    = 1u << 1;
constexpr uint32_t COLLISION_LAYER_PEDESTRIAN = 1u << 2;
constexpr uint32_t COLLISION_LAYER_PROP       = 1u << 3;
constexpr uint32_t COLLISION_LAYER_TERRAIN    = 1u << 4;
constexpr uint32_t COLLISION_LAYER_ALL        = 0xFFFFFFFFu;

/**
 * Pure freestanding C++20 / WASM SIMD128 Flat-Buffer Collision Broadphase & Swept Segment CCD Kernel.
 * - Stores up to 4,096 AABB/OBB colliders in contiguous 16-byte aligned SoA buffers.
 * - Multi-cell O(1) 2D spatial hash grid for local queries + SIMD128 4-wide AABB sweep for wide queries.
 * - Exact 2D SAT narrowphase (OBB-vs-OBB/AABB and Circle-vs-OBB/AABB) with MTV pushout normals.
 * - Continuous Swept Segment CCD with binary-search TOI refinement & collision-free wall-slide recovery
 *   for high-speed vehicles (> 90 km/h) and pedestrians.
 */
class CollisionKernel {
public:
    float cellSize = 16.0f;
    float invCellSize = 1.0f / 16.0f;
    int32_t bodyCount = 0;

    // Input SoA body descriptors (16-byte aligned for SIMD128)
    alignas(16) float bodyCx[MAX_COLLISION_BODIES];
    alignas(16) float bodyCz[MAX_COLLISION_BODIES];
    alignas(16) float bodyHalfW[MAX_COLLISION_BODIES];
    alignas(16) float bodyHalfD[MAX_COLLISION_BODIES];
    alignas(16) float bodyYaw[MAX_COLLISION_BODIES];
    alignas(16) float bodyMinY[MAX_COLLISION_BODIES];
    alignas(16) float bodyMaxY[MAX_COLLISION_BODIES];
    uint32_t bodyLayerMask[MAX_COLLISION_BODIES];
    int32_t bodyUserId[MAX_COLLISION_BODIES];
    uint8_t bodyKind[MAX_COLLISION_BODIES];

    // Precomputed trig & tight world AABBs for fast SIMD128 broadphase
    alignas(16) float bodyCosYaw[MAX_COLLISION_BODIES];
    alignas(16) float bodySinYaw[MAX_COLLISION_BODIES];
    alignas(16) float bodyMinX[MAX_COLLISION_BODIES];
    alignas(16) float bodyMaxX[MAX_COLLISION_BODIES];
    alignas(16) float bodyMinZ[MAX_COLLISION_BODIES];
    alignas(16) float bodyMaxZ[MAX_COLLISION_BODIES];

    // Multi-cell spatial hash grid (O(1) local broadphase with stamp-based dedup)
    int32_t cellHead[COLLISION_GRID_TABLE];
    int32_t nodeBodyIdx[COLLISION_MAX_GRID_NODES];
    int32_t nodeCellX[COLLISION_MAX_GRID_NODES];
    int32_t nodeCellZ[COLLISION_MAX_GRID_NODES];
    int32_t nodeNext[COLLISION_MAX_GRID_NODES];
    int32_t gridNodeCount = 0;

    int32_t largeBodies[COLLISION_MAX_LARGE_BODIES];
    int32_t largeBodyCount = 0;

    mutable uint32_t bodyLastStamp[MAX_COLLISION_BODIES];
    mutable uint32_t queryStamp = 1;

    // Single-query outputs
    int32_t outHitIndices[MAX_COLLISION_HITS];
    int32_t outHitUserIds[MAX_COLLISION_HITS];
    int32_t outHitCount = 0;

    int32_t outCollided = 0;
    int32_t outHitBodyIdx = -1;
    int32_t outHitUserId = -1;
    float outMtvX = 0.0f;
    float outMtvZ = 0.0f;
    float outNormalX = 0.0f;
    float outNormalZ = 0.0f;
    float outPenetration = 0.0f;

    // Swept CCD single-query outputs
    int32_t outSweepClear = 1;
    float outSweepToi = 1.0f;
    float outSafeX = 0.0f;
    float outSafeZ = 0.0f;
    float outSlideX = 0.0f;
    float outSlideZ = 0.0f;

    // Batched query flat SoA buffers
    float queryFromX[MAX_COLLISION_QUERIES];
    float queryFromZ[MAX_COLLISION_QUERIES];
    float queryToX[MAX_COLLISION_QUERIES];
    float queryToZ[MAX_COLLISION_QUERIES];
    float queryHalfW[MAX_COLLISION_QUERIES]; // or circle radius for batchTestCircles
    float queryHalfD[MAX_COLLISION_QUERIES];
    float queryYaw[MAX_COLLISION_QUERIES];
    float queryMinY[MAX_COLLISION_QUERIES];
    float queryMaxY[MAX_COLLISION_QUERIES];
    uint32_t queryLayerMask[MAX_COLLISION_QUERIES];
    int32_t queryIgnoreUserId[MAX_COLLISION_QUERIES];

    uint8_t outBatchClear[MAX_COLLISION_QUERIES];
    float outBatchToi[MAX_COLLISION_QUERIES];
    float outBatchSafeX[MAX_COLLISION_QUERIES];
    float outBatchSafeZ[MAX_COLLISION_QUERIES];
    float outBatchSlideX[MAX_COLLISION_QUERIES];
    float outBatchSlideZ[MAX_COLLISION_QUERIES];
    float outBatchNormalX[MAX_COLLISION_QUERIES];
    float outBatchNormalZ[MAX_COLLISION_QUERIES];
    int32_t outBatchHitUserId[MAX_COLLISION_QUERIES];

    constexpr CollisionKernel() noexcept = default;

    void reset(float newCellSize = 16.0f) noexcept;

    int32_t addAabb(
        int32_t userId,
        uint32_t layerMask,
        float minX, float maxX,
        float minY, float maxY,
        float minZ, float maxZ
    ) noexcept;

    int32_t addObb(
        int32_t userId,
        uint32_t layerMask,
        float cx, float cz,
        float halfW, float halfD,
        float yaw,
        float minY, float maxY
    ) noexcept;

    /**
     * Rebuilds tight world AABBs (SIMD128-accelerated) and spatial hash grid from raw
     * flat buffers `[0..count)` written directly via WASM linear memory views.
     */
    int32_t buildBroadphaseFromBuffers(int32_t count, float newCellSize = 16.0f) noexcept;

    /**
     * Queries all bodies overlapping the 3D AABB & layerMask. Writes up to MAX_COLLISION_HITS
     * into outHitIndices / outHitUserIds and returns hit count.
     */
    int32_t queryAabbBroadphase(
        float minX, float maxX,
        float minY, float maxY,
        float minZ, float maxZ,
        uint32_t layerMask
    ) noexcept;

    /**
     * Exact 2D SAT narrowphase overlap test for a moving OBB against all broadphase candidates.
     * Returns 1 if colliding (populating outMtvX/Z, outNormalX/Z, outPenetration, outHitBodyIdx/UserId), 0 if clear.
     */
    int32_t testObbOverlap(
        float cx, float cz,
        float halfW, float halfD,
        float yaw,
        float minY, float maxY,
        uint32_t layerMask,
        int32_t ignoreUserId = -1
    ) noexcept;

    /**
     * Exact 2D Circle-vs-OBB/AABB narrowphase overlap test for pedestrians & FP capsules.
     * Returns 1 if colliding, 0 if clear.
     */
    int32_t testCircleOverlap(
        float cx, float cz,
        float radius,
        float minY, float maxY,
        uint32_t layerMask,
        int32_t ignoreUserId = -1
    ) noexcept;

    /**
     * Swept segment CCD helper for vehicles (OBB swept from (fromX,fromZ) to (toX,toZ)).
     * Returns 1 if full segment is CLEAR, 0 if BLOCKED (populating outSweepToi, outSafeX/Z,
     * outSlideX/Z, outNormalX/Z, outHitBodyIdx/UserId).
     */
    int32_t sweepObbSegment(
        float fromX, float fromZ,
        float toX, float toZ,
        float halfW, float halfD,
        float yaw,
        float minY, float maxY,
        uint32_t layerMask,
        int32_t ignoreUserId = -1,
        float maxStepM = 0.45f
    ) noexcept;

    /**
     * Swept segment CCD helper for pedestrians / circular agents.
     * Returns 1 if full segment is CLEAR, 0 if BLOCKED.
     */
    int32_t sweepCircleSegment(
        float fromX, float fromZ,
        float toX, float toZ,
        float radius,
        float minY, float maxY,
        uint32_t layerMask,
        int32_t ignoreUserId = -1,
        float maxStepM = 0.35f
    ) noexcept;

    /**
     * Batched OBB swept CCD over flat query buffers `[0..count)`.
     * Returns count of clear sweeps.
     */
    int32_t batchSweepObb(int32_t count, float maxStepM = 0.45f) noexcept;

    /**
     * Batched circle overlap & MTV resolution over flat query buffers `[0..count)`.
     * Uses queryFromX/Z as center and queryHalfW as radius. Returns count of colliding queries.
     */
    int32_t batchTestCircles(int32_t count) noexcept;

private:
    static inline uint32_t hashCell(int32_t cx, int32_t cz) noexcept {
        const uint32_t hx = static_cast<uint32_t>(cx) * 73856093u;
        const uint32_t hz = static_cast<uint32_t>(cz) * 19349663u;
        return (hx ^ hz) & static_cast<uint32_t>(COLLISION_GRID_TABLE - 1);
    }

    uint32_t nextStamp() const noexcept;
    void insertBodyIntoGrid(int32_t idx) noexcept;

    int32_t gatherBroadphaseCandidates(
        float minX, float maxX,
        float minY, float maxY,
        float minZ, float maxZ,
        uint32_t layerMask,
        int32_t* dstIndices,
        int32_t maxOut
    ) const noexcept;

    bool satObbVsBody(
        float ax, float az, float aHw, float aHd, float aCos, float aSin,
        int32_t bodyIdx,
        float& outPen, float& outNx, float& outNz
    ) const noexcept;

    bool circleVsBody(
        float cx, float cz, float radius,
        int32_t bodyIdx,
        float& outPen, float& outNx, float& outNz
    ) const noexcept;

    bool evalObbAgainstCandidates(
        float cx, float cz, float hw, float hd, float cosY, float sinY,
        float minY, float maxY, int32_t ignoreUserId,
        const int32_t* candidates, int32_t candCount,
        int32_t& hitIdx, float& bestPen, float& bestNx, float& bestNz
    ) const noexcept;

    bool evalCircleAgainstCandidates(
        float cx, float cz, float radius,
        float minY, float maxY, int32_t ignoreUserId,
        const int32_t* candidates, int32_t candCount,
        int32_t& hitIdx, float& bestPen, float& bestNx, float& bestNz
    ) const noexcept;
};

} // namespace arscity::physics
