#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::spatial {

constexpr int32_t MAX_BATCH_INSTANCES = 4096;

/**
 * Pure freestanding C++20 Spatial Frustum Culling, LOD Classification & SIMD128 TRS Matrix Kernel.
 * Extracts normalized Gribb-Hartmann frustum planes from the active camera ViewProjection matrix,
 * computes 4x4 column-major instance matrices cleanly in WASM, and classifies First-Person
 * hybrid interior/exterior/frustum visibility in sub-millisecond time.
 */
class SpatialCullingBatchKernel {
public:
    // Input instance transforms & bounding radii
    float posX[MAX_BATCH_INSTANCES];
    float posY[MAX_BATCH_INSTANCES];
    float posZ[MAX_BATCH_INSTANCES];
    float yaw[MAX_BATCH_INSTANCES];
    float scaleXYZ[MAX_BATCH_INSTANCES * 3];
    float radii[MAX_BATCH_INSTANCES];

    // Camera frustum planes [a, b, c, d] x 6 normalized
    float frustumPlanes[6 * 4];
    float viewProjMatrix[16];

    // Contiguous column-major 4x4 TRS matrices & visibility outputs
    float outMatrices[MAX_BATCH_INSTANCES * 16];
    int32_t outVisibleIndices[MAX_BATCH_INSTANCES];
    uint8_t outVisibleMask[MAX_BATCH_INSTANCES];
    uint8_t outInteriorMask[MAX_BATCH_INSTANCES];
    uint8_t outFrustumCulledMask[MAX_BATCH_INSTANCES];
    uint8_t outLodTier[MAX_BATCH_INSTANCES]; // 0=near, 1=mid, 2=far
    int32_t outVisibleCount = 0;

    constexpr SpatialCullingBatchKernel() noexcept = default;

    void extractFrustumPlanes() noexcept;

    /**
     * Composes column-major 4x4 TRS matrices into `outMatrices` for instances `[0..count)`,
     * evaluates frustum + distance visibility, and packs visible indices + LOD tiers.
     */
    int32_t composeTRSAndCullBatch(
        int32_t count,
        float camX, float camY, float camZ,
        float maxDist, float nearBypassDist, float defaultRadius
    ) noexcept;

    /**
     * Classifies Arscity v5.0 First-Person Smart Hybrid Culling per building:
     * - Exterior stays visible out to 4500m
     * - Interior visible ONLY if dist < interiorCutoffM (55m) OR activeIndoorIdx OR xRayActive
     * - frustumCulled = 0 when dist < nearFrustumBypassM (20m), else 1 (GPU frustum culled)
     */
    int32_t classifyHybridBuildingVisibility(
        int32_t count,
        float camX, float camZ,
        float interiorCutoffM,
        float nearFrustumBypassM,
        int32_t xRayActive,
        int32_t activeIndoorIdx
    ) noexcept;
};

} // namespace arscity::spatial
