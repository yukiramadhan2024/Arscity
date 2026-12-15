#include "core/physics/PhysicsLodKernel.hpp"

namespace arscity::physics {

using namespace arscity::math;

void PhysicsLodKernel::resetColliders(float cellSize) noexcept {
    colliderCount = 0;
    maxColliderHalfExtent = 0.0f;
    colliderGrid.clear(cellSize);
}

int32_t PhysicsLodKernel::addFurnitureCollider(
    int32_t itemId,
    int32_t floorIndex,
    float localX,
    float localZ,
    float baseY,
    float height,
    float width,
    float depth,
    float rotationY
) noexcept {
    if (colliderCount >= MAX_PHYS_COLLIDERS) return -1;
    const float c = absf(cosf_det(rotationY));
    const float s = absf(sinf_det(rotationY));
    const float effHalfW = 0.5f * (width * c + depth * s);
    const float effHalfD = 0.5f * (width * s + depth * c);

    const int32_t idx = colliderCount++;
    colItemId[idx] = itemId;
    colFloor[idx] = floorIndex;
    colX[idx] = localX;
    colZ[idx] = localZ;
    colBaseY[idx] = baseY;
    colHeight[idx] = height;
    colHalfW[idx] = effHalfW;
    colHalfD[idx] = effHalfD;

    const float maxExt = maxf(effHalfW, effHalfD);
    if (maxExt > maxColliderHalfExtent) {
        maxColliderHalfExtent = maxExt;
    }
    colliderGrid.insert(idx, localX, localZ);
    return idx;
}

int32_t PhysicsLodKernel::testFurnitureMoveLocal2D(
    float curLocalX,
    float curLocalZ,
    float nextLocalX,
    float nextLocalZ,
    float playerFeetLocalY,
    int32_t currentFloor,
    int32_t ignoredItemId,
    float playerRadius
) const noexcept {
    if (colliderCount == 0) return 1;

    const float queryRadius = maxColliderHalfExtent + playerRadius + 0.5f;
    bool blocked = false;

    colliderGrid.queryRadius(nextLocalX, nextLocalZ, queryRadius, [&](int32_t idx) noexcept -> bool {
        if (colItemId[idx] == ignoredItemId) return true;
        if (colFloor[idx] != currentFloor) return true;

        const float furHeight = colHeight[idx];
        if (furHeight <= 0.4f) return true;

        // Allow jumping cleanly above low furniture if feet clear the top
        if (playerFeetLocalY >= colBaseY[idx] + furHeight - 0.05f) return true;

        const float padW = colHalfW[idx] + playerRadius;
        const float padD = colHalfD[idx] + playerRadius;
        const float relNextX = absf(nextLocalX - colX[idx]);
        const float relNextZ = absf(nextLocalZ - colZ[idx]);

        if (relNextX < padW && relNextZ < padD) {
            const float relCurX = absf(curLocalX - colX[idx]);
            const float relCurZ = absf(curLocalZ - colZ[idx]);

            // If already slightly inside (e.g., standing up from a seat), permit outward escape
            if (relCurX < padW && relCurZ < padD) {
                const float curNormDist = hypot2f(relCurX / padW, relCurZ / padD);
                const float nextNormDist = hypot2f(relNextX / padW, relNextZ / padD);
                if (nextNormDist < curNormDist) {
                    blocked = true;
                    return false;
                }
            } else {
                blocked = true;
                return false;
            }
        }
        return true;
    });

    return blocked ? 0 : 1;
}

int32_t PhysicsLodKernel::resolveFurnitureSlideWorld2D(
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
    float playerRadius
) noexcept {
    const float cosR = cosf_det(bldRotY);
    const float sinR = sinf_det(bldRotY);

    const float curDx = curWorldX - bldXWorld;
    const float curDz = curWorldZ - bldZWorld;
    const float curLocalX = curDx * cosR - curDz * sinR;
    const float curLocalZ = curDx * sinR + curDz * cosR;

    const float nextFullDx = (curWorldX + dx) - bldXWorld;
    const float nextFullDz = (curWorldZ + dz) - bldZWorld;
    const float nextFullX = nextFullDx * cosR - nextFullDz * sinR;
    const float nextFullZ = nextFullDx * sinR + nextFullDz * cosR;

    if (testFurnitureMoveLocal2D(
        curLocalX, curLocalZ, nextFullX, nextFullZ,
        playerFeetLocalY, currentFloor, ignoredItemId, playerRadius
    ) == 1) {
        outSlideDx = dx;
        outSlideDz = dz;
        return 1;
    }

    // Try axis-separated X then Z slide in world XZ
    const float nextXOnlyDx = (curWorldX + dx) - bldXWorld;
    const float nextXOnlyX = nextXOnlyDx * cosR - curDz * sinR;
    const float nextXOnlyZ = nextXOnlyDx * sinR + curDz * cosR;
    const bool okX = (absf(dx) > 1e-6f) && (testFurnitureMoveLocal2D(
        curLocalX, curLocalZ, nextXOnlyX, nextXOnlyZ,
        playerFeetLocalY, currentFloor, ignoredItemId, playerRadius
    ) == 1);

    const float nextZOnlyDz = (curWorldZ + dz) - bldZWorld;
    const float nextZOnlyX = curDx * cosR - nextZOnlyDz * sinR;
    const float nextZOnlyZ = curDx * sinR + nextZOnlyDz * cosR;
    const bool okZ = (absf(dz) > 1e-6f) && (testFurnitureMoveLocal2D(
        curLocalX, curLocalZ, nextZOnlyX, nextZOnlyZ,
        playerFeetLocalY, currentFloor, ignoredItemId, playerRadius
    ) == 1);

    outSlideDx = okX ? dx : 0.0f;
    outSlideDz = okZ ? dz : 0.0f;
    return (okX || okZ) ? 2 : 0;
}

void PhysicsLodKernel::resetLodBuildings() noexcept {
    buildingCount = 0;
}

int32_t PhysicsLodKernel::addLodBuilding(
    float x,
    float z,
    float width,
    float length,
    float rotationY,
    int32_t prevZone,
    int32_t flags
) noexcept {
    if (buildingCount >= MAX_LOD_BUILDINGS) return -1;
    const int32_t idx = buildingCount++;
    bldX[idx] = x;
    bldZ[idx] = z;
    bldHalfW[idx] = maxf(0.1f, width * 0.5f);
    bldHalfL[idx] = maxf(0.1f, length * 0.5f);
    bldCosR[idx] = cosf_det(rotationY);
    bldSinR[idx] = sinf_det(rotationY);
    bldPrevZone[idx] = prevZone;
    bldFlags[idx] = flags;
    return idx;
}

void PhysicsLodKernel::evaluateLodBatch(
    float camX,
    float camZ,
    int32_t isFirstPerson,
    int32_t hasIndoorHost,
    int32_t isXRayActive
) noexcept {
    outCountZ0 = 0;
    outCountZ1 = 0;
    outCountZ2 = 0;

    const bool fp = isFirstPerson != 0;
    const bool xray = isXRayActive != 0;
    const bool indoorActive = hasIndoorHost != 0;

    for (int32_t i = 0; i < buildingCount; ++i) {
        const float dx = camX - bldX[i];
        const float dz = camZ - bldZ[i];
        const float c = bldCosR[i];
        const float s = bldSinR[i];

        // Exact inverse of BuildingManager.getBuildingWorldFootprint:
        // world = (lx*c - lz*s, lx*s + lz*c) => local = (dx*c + dz*s, -dx*s + dz*c)
        const float lx = dx * c + dz * s;
        const float lz = -dx * s + dz * c;

        const float qx = maxf(0.0f, absf(lx) - bldHalfW[i]);
        const float qz = maxf(0.0f, absf(lz) - bldHalfL[i]);
        const float dist = hypot2f(qx, qz);
        outDist[i] = dist;

        const int32_t flags = bldFlags[i];
        const bool isSelected = (flags & 1) != 0;
        const bool isIndoorHost = (flags & 2) != 0;
        const bool isOpenWall = (flags & 4) != 0;

        int32_t zone = 0;
        if (fp || isSelected || isIndoorHost) {
            zone = 0;
        } else {
            zone = computeZoneWithHysteresis(bldPrevZone[i], dist);
        }
        outZone[i] = zone;

        if (zone == 0) ++outCountZ0;
        else if (zone == 1) ++outCountZ1;
        else ++outCountZ2;

        const bool forceFullDetail = isSelected || isIndoorHost || fp;
        const bool interiorVis = fp
            ? (isIndoorHost || xray || dist < FP_INTERIOR_CULL_RADIUS_M)
            : (forceFullDetail || (indoorActive ? isIndoorHost : (zone == 0 || isOpenWall)));
        const bool furnitureVis = fp
            ? (isIndoorHost || xray || dist < FP_INTERIOR_CULL_RADIUS_M)
            : (forceFullDetail || (indoorActive ? isIndoorHost : (dist < 30.0f)));
        const bool keepUnculled = fp
            ? (isIndoorHost || dist < FP_FRUSTUM_UNCULLED_RADIUS_M)
            : isIndoorHost;
        const bool frustumCulled = fp ? !keepUnculled : true;

        int32_t visMask = 0;
        if (interiorVis) visMask |= 1;
        if (frustumCulled) visMask |= 2;
        if (keepUnculled) visMask |= 4;
        if (furnitureVis) visMask |= 8;
        outVisFlags[i] = visMask;
    }
}

} // namespace arscity::physics
