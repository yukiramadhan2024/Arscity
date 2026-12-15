#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"

namespace arscity::physics {

constexpr int32_t MAX_PHYS_COLLIDERS = 4096;
constexpr int32_t MAX_LOD_BUILDINGS = 2048;

constexpr float FP_INTERIOR_CULL_RADIUS_M = 55.0f;
constexpr float FP_FRUSTUM_UNCULLED_RADIUS_M = 20.0f;

/**
 * Pure C++20 O(1) Furniture Spatial Collision & Batch Spatial LOD Kernel.
 * - Part 1: SpatialHashGrid 2D furniture & interior obstacle test + axis-separated slide
 *   with exact jump clearance and outward escape parity with FirstPersonController.
 * - Part 2: Batch rotated-footprint distance, dual-hysteresis 3-zone LOD (24/27m, 62/68m),
 *   and Smart Hybrid First-Person Culling (<55m interior, <20m unculled) for <=2,048 buildings.
 */
class PhysicsLodKernel {
public:
    // Part 1: O(1) Spatial Hash Colliders (building-local space)
    arscity::spatial::SpatialHashGrid<MAX_PHYS_COLLIDERS, 4096> colliderGrid;
    float colX[MAX_PHYS_COLLIDERS];
    float colZ[MAX_PHYS_COLLIDERS];
    float colBaseY[MAX_PHYS_COLLIDERS];
    float colHeight[MAX_PHYS_COLLIDERS];
    float colHalfW[MAX_PHYS_COLLIDERS];
    float colHalfD[MAX_PHYS_COLLIDERS];
    int32_t colFloor[MAX_PHYS_COLLIDERS];
    int32_t colItemId[MAX_PHYS_COLLIDERS];
    int32_t colliderCount = 0;
    float maxColliderHalfExtent = 0.0f;

    float outSlideDx = 0.0f;
    float outSlideDz = 0.0f;

    // Part 2: Batch Spatial LOD & Smart Hybrid First-Person Culling
    float bldX[MAX_LOD_BUILDINGS];
    float bldZ[MAX_LOD_BUILDINGS];
    float bldHalfW[MAX_LOD_BUILDINGS];
    float bldHalfL[MAX_LOD_BUILDINGS];
    float bldCosR[MAX_LOD_BUILDINGS];
    float bldSinR[MAX_LOD_BUILDINGS];
    int32_t bldPrevZone[MAX_LOD_BUILDINGS];
    int32_t bldFlags[MAX_LOD_BUILDINGS]; // bit0=selected, bit1=indoorHost, bit2=openWall
    int32_t buildingCount = 0;

    float outDist[MAX_LOD_BUILDINGS];
    int32_t outZone[MAX_LOD_BUILDINGS];
    int32_t outVisFlags[MAX_LOD_BUILDINGS]; // bit0=interiorVis, bit1=frustumCulled, bit2=keepUnculled, bit3=furnitureVis
    int32_t outCountZ0 = 0;
    int32_t outCountZ1 = 0;
    int32_t outCountZ2 = 0;

    constexpr PhysicsLodKernel() noexcept = default;

    // Part 1 API
    void resetColliders(float cellSize = 4.0f) noexcept;
    int32_t addFurnitureCollider(
        int32_t itemId,
        int32_t floorIndex,
        float localX,
        float localZ,
        float baseY,
        float height,
        float width,
        float depth,
        float rotationY
    ) noexcept;

    /** Returns 1 if move in building-local XZ is clear, 0 if blocked. */
    int32_t testFurnitureMoveLocal2D(
        float curLocalX,
        float curLocalZ,
        float nextLocalX,
        float nextLocalZ,
        float playerFeetLocalY,
        int32_t currentFloor,
        int32_t ignoredItemId,
        float playerRadius = 0.20f
    ) const noexcept;

    /**
     * Resolves 2D slide in world XZ using FirstPersonController local-frame transform.
     * Returns 1 if full step clear, 2 if partial slide applied, 0 if fully blocked.
     */
    int32_t resolveFurnitureSlideWorld2D(
        float bldXWorld,
        float bldZWorld,
        float bldRotY,
        float curWorldX,
        float curWorldZ,
        float dx,
        float dz,
        float playerFeetLocalY,
        int32_t currentFloor,
        int32_t ignoredItemId,
        float playerRadius = 0.20f
    ) noexcept;

    // Part 2 API
    void resetLodBuildings() noexcept;
    int32_t addLodBuilding(
        float x,
        float z,
        float width,
        float length,
        float rotationY,
        int32_t prevZone,
        int32_t flags
    ) noexcept;

    static inline int32_t computeZoneWithHysteresis(int32_t prevZone, float dist) noexcept {
        if (prevZone < 0) {
            prevZone = (dist < 24.0f) ? 0 : (dist > 65.0f ? 2 : 1);
        }
        if (prevZone == 0) {
            if (dist > 27.0f) return dist > 68.0f ? 2 : 1;
            return 0;
        }
        if (prevZone == 1) {
            if (dist < 24.0f) return 0;
            if (dist > 68.0f) return 2;
            return 1;
        }
        if (dist < 24.0f) return 0;
        if (dist < 62.0f) return 1;
        return 2;
    }

    void evaluateLodBatch(
        float camX,
        float camZ,
        int32_t isFirstPerson,
        int32_t hasIndoorHost,
        int32_t isXRayActive
    ) noexcept;
};

} // namespace arscity::physics
