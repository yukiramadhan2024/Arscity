#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::render {

constexpr int32_t MAX_VIS_OBJECTS = 16384;

constexpr uint8_t VIS_FLAG_ACTIVE         = 1u << 0;
constexpr uint8_t VIS_FLAG_ALWAYS_VISIBLE = 1u << 1;
constexpr uint8_t VIS_FLAG_USE_AABB       = 1u << 2;

constexpr uint8_t VIS_LOD_NEAR   = 0;
constexpr uint8_t VIS_LOD_MID    = 1;
constexpr uint8_t VIS_LOD_FAR    = 2;
constexpr uint8_t VIS_LOD_CULLED = 3;

/**
 * Pure freestanding C++20 / WASM SIMD128 6-Plane Frustum + Distance LOD Culler & Compact Packer.
 * Processes 4 bounding volumes per SIMD128 instruction across up to 16,384 city objects
 * (buildings, flora, props, lamps, vehicles), classifies 3 distance LOD tiers with optional
 * hysteresis, and packs compact visible-index & per-LOD draw-bucket index arrays with zero allocation.
 */
class VisibilityCullerKernel {
public:
    // 16-byte aligned SoA bounding volumes
    alignas(16) float centerX[MAX_VIS_OBJECTS];
    alignas(16) float centerY[MAX_VIS_OBJECTS];
    alignas(16) float centerZ[MAX_VIS_OBJECTS];
    alignas(16) float radius[MAX_VIS_OBJECTS];
    alignas(16) float halfExtX[MAX_VIS_OBJECTS];
    alignas(16) float halfExtY[MAX_VIS_OBJECTS];
    alignas(16) float halfExtZ[MAX_VIS_OBJECTS];
    uint8_t flags[MAX_VIS_OBJECTS];
    uint8_t prevLodTier[MAX_VIS_OBJECTS];

    // Column-major 4x4 ViewProjection matrix & extracted normalized 6 frustum planes
    alignas(16) float viewProjMatrix[16];
    alignas(16) float planes[6 * 4];    // [a, b, c, d] normalized
    alignas(16) float absPlanes[6 * 4]; // [|a|, |b|, |c|, 0] for fast AABB p-vertex test

    // Outputs
    alignas(16) float outDistSq[MAX_VIS_OBJECTS];
    uint8_t outVisibleMask[MAX_VIS_OBJECTS];
    uint8_t outLodTier[MAX_VIS_OBJECTS];
    int32_t outVisibleIndices[MAX_VIS_OBJECTS];
    int32_t outLod0Indices[MAX_VIS_OBJECTS];
    int32_t outLod1Indices[MAX_VIS_OBJECTS];
    int32_t outLod2Indices[MAX_VIS_OBJECTS];

    int32_t outVisibleCount = 0;
    int32_t outFrustumCulledCount = 0;
    int32_t outDistanceCulledCount = 0;
    int32_t outLod0Count = 0;
    int32_t outLod1Count = 0;
    int32_t outLod2Count = 0;

    constexpr VisibilityCullerKernel() noexcept = default;

    void reset(int32_t count = 0) noexcept;

    /**
     * Extracts 6 normalized Gribb-Hartmann frustum planes from column-major viewProjMatrix[16]
     * (matching THREE.Matrix4.elements of projectionMatrix * matrixWorldInverse).
     */
    void extractFrustumPlanes() noexcept;

    /**
     * Directly writes and normalizes one of the 6 frustum planes [0..5].
     */
    void setFrustumPlane(int32_t planeIdx, float a, float b, float c, float d) noexcept;

    /**
     * SIMD128 4-wide sphere 6-plane frustum + distance LOD culling & compact index packing.
     * Returns outVisibleCount.
     */
    int32_t cullSpheresBatch(
        int32_t count,
        float camX, float camY, float camZ,
        float lod0Dist, float lod1Dist, float maxDist,
        float nearBypassDist = 0.0f,
        float hysteresisM = 0.0f
    ) noexcept;

    /**
     * SIMD128 4-wide AABB 6-plane frustum (exact p-vertex radius) + distance LOD culling & compact packing.
     * Returns outVisibleCount.
     */
    int32_t cullAabbsBatch(
        int32_t count,
        float camX, float camY, float camZ,
        float lod0Dist, float lod1Dist, float maxDist,
        float nearBypassDist = 0.0f,
        float hysteresisM = 0.0f
    ) noexcept;

    /**
     * Mixed sphere/AABB batch culling honoring per-object VIS_FLAG_USE_AABB, VIS_FLAG_ACTIVE,
     * and VIS_FLAG_ALWAYS_VISIBLE flags.
     */
    int32_t cullMixedBatch(
        int32_t count,
        float camX, float camY, float camZ,
        float lod0Dist, float lod1Dist, float maxDist,
        float nearBypassDist = 0.0f,
        float hysteresisM = 0.0f
    ) noexcept;

private:
    static inline uint8_t classifyLodTier(
        float distSq,
        uint8_t prevTier,
        float lod0Dist,
        float lod1Dist,
        float hyst
    ) noexcept {
        const float h = arscity::math::maxf(0.0f, hyst);
        float d0 = lod0Dist;
        float d1 = lod1Dist;
        if (h > 0.0f && prevTier <= VIS_LOD_FAR) {
            if (prevTier == VIS_LOD_NEAR) {
                d0 = lod0Dist + h;
                d1 = lod1Dist + h;
            } else if (prevTier == VIS_LOD_MID) {
                d0 = arscity::math::maxf(0.0f, lod0Dist - h);
                d1 = lod1Dist + h;
            } else {
                d0 = arscity::math::maxf(0.0f, lod0Dist - h);
                d1 = arscity::math::maxf(0.0f, lod1Dist - h);
            }
        }
        if (distSq <= d0 * d0) return VIS_LOD_NEAR;
        if (distSq <= d1 * d1) return VIS_LOD_MID;
        return VIS_LOD_FAR;
    }

    inline void emitVisibleObject(
        int32_t idx,
        float distSq,
        float lod0Dist,
        float lod1Dist,
        float hysteresisM
    ) noexcept {
        const uint8_t tier = classifyLodTier(distSq, prevLodTier[idx], lod0Dist, lod1Dist, hysteresisM);
        outVisibleMask[idx] = 1u;
        outLodTier[idx] = tier;
        prevLodTier[idx] = tier;
        outVisibleIndices[outVisibleCount++] = idx;
        if (tier == VIS_LOD_NEAR) {
            outLod0Indices[outLod0Count++] = idx;
        } else if (tier == VIS_LOD_MID) {
            outLod1Indices[outLod1Count++] = idx;
        } else {
            outLod2Indices[outLod2Count++] = idx;
        }
    }
};

} // namespace arscity::render
