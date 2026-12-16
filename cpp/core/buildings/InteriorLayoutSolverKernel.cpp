#include "core/buildings/InteriorLayoutSolverKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void InteriorLayoutSolverKernel::reset() noexcept {
    outRoomCount = 0;
    outItemCount = 0;
    outUsableAreaM2 = 0.0f;
    outCirculationPct = 0.0f;
    outMinCorridorWidth = 1.25f;
    hasStairKeepout = false;
    stairKeepoutX0 = stairKeepoutZ0 = stairKeepoutX1 = stairKeepoutZ1 = 0.0f;
}

int32_t InteriorLayoutSolverKernel::pushRoom(
    int32_t rType,
    float x0, float z0, float x1, float z1,
    float doorX, float doorZ
) noexcept {
    if (outRoomCount >= MAX_SOLVED_ROOMS) return -1;
    const float minX = minf(x0, x1), maxX = maxf(x0, x1);
    const float minZ = minf(z0, z1), maxZ = maxf(z0, z1);
    if ((maxX - minX) < 0.8f || (maxZ - minZ) < 0.8f) return -1;

    const int32_t idx = outRoomCount++;
    roomId[idx] = idx;
    roomType[idx] = rType;
    roomX0[idx] = minX;
    roomZ0[idx] = minZ;
    roomX1[idx] = maxX;
    roomZ1[idx] = maxZ;
    roomDoorX[idx] = doorX;
    roomDoorZ[idx] = doorZ;
    return idx;
}

bool InteriorLayoutSolverKernel::checkPlacementClear(
    int32_t rIdx,
    float cx, float cz,
    float effHalfW, float effHalfD
) noexcept {
    const float wallMargin = 0.24f;
    const float rx0 = roomX0[rIdx] + wallMargin;
    const float rz0 = roomZ0[rIdx] + wallMargin;
    const float rx1 = roomX1[rIdx] - wallMargin;
    const float rz1 = roomZ1[rIdx] - wallMargin;

    if ((cx - effHalfW) < rx0 || (cx + effHalfW) > rx1) return false;
    if ((cz - effHalfD) < rz0 || (cz + effHalfD) > rz1) return false;

    // Exterior envelope wall clearance (>= 0.24m inside facade footprint)
    if ((cx - effHalfW) < (-buildingHalfW + wallMargin) || (cx + effHalfW) > (buildingHalfW - wallMargin)) return false;
    if ((cz - effHalfD) < (-buildingHalfD + wallMargin) || (cz + effHalfD) > (buildingHalfD - wallMargin)) return false;

    // Doorway swing keepout circle (1.15m clearance around room doorway)
    const float ddx = cx - roomDoorX[rIdx];
    const float ddz = cz - roomDoorZ[rIdx];
    const float minDoorR = 1.15f + minf(effHalfW, effHalfD) * 0.45f;
    if ((ddx * ddx + ddz * ddz) < (minDoorR * minDoorR)) return false;

    // Stairwell keepout check
    if (hasStairKeepout) {
        if ((cx + effHalfW) > stairKeepoutX0 && (cx - effHalfW) < stairKeepoutX1 &&
            (cz + effHalfD) > stairKeepoutZ0 && (cz - effHalfD) < stairKeepoutZ1) {
            return false;
        }
    }

    // Pairwise AABB non-overlap check against all previously placed items
    const float gap = 0.14f;
    for (int32_t i = 0; i < outItemCount; ++i) {
        if (absf(itemY[i] - floorLevelY) > 0.5f) continue;
        const float ox = itemHalfW[i] + effHalfW + gap;
        const float oz = itemHalfD[i] + effHalfD + gap;
        if (absf(cx - itemX[i]) < ox && absf(cz - itemZ[i]) < oz) {
            return false;
        }
    }
    return true;
}

bool InteriorLayoutSolverKernel::tryPlaceItem(
    int32_t rIdx,
    int32_t fCode,
    float cx, float cz,
    float yaw,
    float rawW, float rawD
) noexcept {
    if (outItemCount >= MAX_SOLVED_ITEMS) return false;
    const float ca = absf(cosf_det(yaw));
    const float sa = absf(sinf_det(yaw));
    const float effHW = 0.5f * (rawW * ca + rawD * sa);
    const float effHD = 0.5f * (rawW * sa + rawD * ca);

    if (!checkPlacementClear(rIdx, cx, cz, effHW, effHD)) return false;

    const int32_t slot = outItemCount++;
    itemCode[slot] = fCode;
    itemRoomId[slot] = roomId[rIdx];
    itemX[slot] = cx;
    itemY[slot] = floorLevelY;
    itemZ[slot] = cz;
    itemYaw[slot] = yaw;
    itemHalfW[slot] = effHW;
    itemHalfD[slot] = effHD;
    return true;
}

void InteriorLayoutSolverKernel::populateRoomFurniture(int32_t rIdx, int32_t bldType, uint32_t seed) noexcept {
    const float x0 = roomX0[rIdx], x1 = roomX1[rIdx];
    const float z0 = roomZ0[rIdx], z1 = roomZ1[rIdx];
    const float rw = x1 - x0;
    const float rd = z1 - z0;
    const float cx = (x0 + x1) * 0.5f;
    const float cz = (z0 + z1) * 0.5f;
    const int32_t rt = roomType[rIdx];

    if (rt == ROOM_CORRIDOR) return;

    if (rt == ROOM_LIVING) {
        tryPlaceItem(rIdx, FURN_SOFA_3SEAT, cx, z0 + 0.82f, 0.0f, 2.0f, 0.85f);
        if (rw >= 4.2f && rd >= 4.0f) {
            tryPlaceItem(rIdx, FURN_DINING_TABLE, x1 - 1.35f, z1 - 1.35f, 0.0f, 1.45f, 1.00f);
        }
    } else if (rt == ROOM_BEDROOM) {
        tryPlaceItem(rIdx, FURN_BED_QUEEN, cx, z0 + 1.32f, 0.0f, 1.65f, 2.05f);
        tryPlaceItem(rIdx, FURN_WARDROBE, x0 + 0.62f, cz, PI * 0.5f, 1.20f, 0.58f);
    } else if (rt == ROOM_KITCHEN) {
        tryPlaceItem(rIdx, FURN_KITCHEN_COUNTER, cx, z0 + 0.62f, 0.0f, minf(2.4f, rw * 0.62f), 0.65f);
    } else if (rt == ROOM_OFFICE) {
        if (rw >= 5.2f && rd >= 4.5f) {
            tryPlaceItem(rIdx, FURN_MEETING_TABLE, cx, cz, 0.0f, 2.4f, 1.2f);
        }
        const int32_t cols = maxi(1, mini(3, static_cast<int32_t>(floorf_fast((rw - 0.8f) / 2.2f))));
        for (int32_t c = 0; c < cols; ++c) {
            const float dx = x0 + 1.15f + static_cast<float>(c) * 2.15f;
            tryPlaceItem(rIdx, FURN_OFFICE_DESK, dx, z0 + 0.90f, 0.0f, 1.45f, 0.75f);
        }
    } else if (rt == ROOM_RETAIL_CAFE) {
        if (bldType == FP_BLD_RUKO) {
            tryPlaceItem(rIdx, FURN_DISPLAY_RACK, x0 + 0.65f, cz, PI * 0.5f, minf(2.6f, rd * 0.55f), 0.55f);
            tryPlaceItem(rIdx, FURN_DISPLAY_RACK, x1 - 0.65f, cz, -PI * 0.5f, minf(2.6f, rd * 0.55f), 0.55f);
        } else {
            const int32_t gx = maxi(1, mini(3, static_cast<int32_t>(floorf_fast((rw - 0.8f) / 2.3f))));
            const int32_t gz = maxi(1, mini(3, static_cast<int32_t>(floorf_fast((rd - 0.8f) / 2.3f))));
            for (int32_t ix = 0; ix < gx; ++ix) {
                for (int32_t iz = 0; iz < gz; ++iz) {
                    const float tx = x0 + 1.25f + static_cast<float>(ix) * 2.20f;
                    const float tz = z0 + 1.25f + static_cast<float>(iz) * 2.20f;
                    tryPlaceItem(rIdx, FURN_CAFE_TABLE_SET, tx, tz, ((seed + ix + iz) & 1u) ? 0.25f : 0.0f, 1.15f, 1.15f);
                }
            }
        }
    } else if (rt == ROOM_CLASSROOM) {
        const int32_t rows = maxi(1, mini(3, static_cast<int32_t>(floorf_fast((rd - 1.6f) / 1.7f))));
        const int32_t cols = maxi(1, mini(3, static_cast<int32_t>(floorf_fast((rw - 1.0f) / 1.8f))));
        for (int32_t r = 0; r < rows; ++r) {
            for (int32_t c = 0; c < cols; ++c) {
                const float sx = x0 + 1.15f + static_cast<float>(c) * 1.75f;
                const float sz = z0 + 1.35f + static_cast<float>(r) * 1.65f;
                tryPlaceItem(rIdx, FURN_SCHOOL_DESK, sx, sz, 0.0f, 1.20f, 0.68f);
            }
        }
    } else if (rt == ROOM_CLINIC_WARD) {
        const int32_t beds = maxi(1, mini(3, static_cast<int32_t>(floorf_fast((rw - 0.8f) / 2.2f))));
        for (int32_t b = 0; b < beds; ++b) {
            const float bx = x0 + 1.25f + static_cast<float>(b) * 2.15f;
            tryPlaceItem(rIdx, FURN_CLINIC_BED, bx, z0 + 1.38f, 0.0f, 1.05f, 2.05f);
        }
    } else if (rt == ROOM_PRAYER_HALL) {
        tryPlaceItem(rIdx, FURN_MIHRAB_PODIUM, cx, z0 + 0.90f, 0.0f, 1.8f, 0.95f);
    }
}

int32_t InteriorLayoutSolverKernel::solveBuildingFloorplan(
    int32_t buildingTypeCode,
    float width,
    float depth,
    int32_t floorIndex,
    float floorH,
    float doorSideAngle,
    uint32_t seed
) noexcept {
    reset();
    (void)doorSideAngle;
    const float safeW = maxf(4.2f, width);
    const float safeD = maxf(4.2f, depth);
    buildingHalfW = safeW * 0.5f;
    buildingHalfD = safeD * 0.5f;
    floorLevelY = static_cast<float>(maxi(0, floorIndex)) * maxf(2.6f, floorH);

    // Clear structural shell wall pullback (>= 0.22m)
    const float xMin = -buildingHalfW + 0.22f;
    const float xMax =  buildingHalfW - 0.22f;
    const float zMin = -buildingHalfD + 0.22f;
    const float zMax =  buildingHalfD - 0.22f;
    const float innerW = xMax - xMin;
    const float innerD = zMax - zMin;

    // Reserve stairwell keepout on upper stories or large multi-story footprints
    if (floorIndex > 0 || safeW >= 8.5f) {
        hasStairKeepout = true;
        stairKeepoutX0 = xMax - 2.6f;
        stairKeepoutX1 = xMax;
        stairKeepoutZ0 = zMin;
        stairKeepoutZ1 = zMin + 3.4f;
    }

    // BSP Partitioning per architectural building typology (with >= 1.2m central corridor spine)
    const float corrW = clampf(minf(innerW, innerD) * 0.16f, 1.20f, 2.20f);
    outMinCorridorWidth = corrW;

    if (buildingTypeCode == FP_BLD_MASJID) {
        pushRoom(ROOM_PRAYER_HALL, xMin, zMin, xMax, zMax, 0.0f, zMax);
    } else if (buildingTypeCode == FP_BLD_KAFE || (buildingTypeCode == FP_BLD_RUKO && floorIndex == 0)) {
        const float backSplit = zMin + innerD * 0.28f;
        pushRoom(ROOM_KITCHEN, xMin, zMin, xMin + innerW * 0.55f, backSplit, 0.0f, backSplit);
        pushRoom(ROOM_BATHROOM, xMin + innerW * 0.55f, zMin, xMax, backSplit, xMin + innerW * 0.7f, backSplit);
        pushRoom(ROOM_RETAIL_CAFE, xMin, backSplit, xMax, zMax, 0.0f, zMax);
    } else if (buildingTypeCode == FP_BLD_KANTOR || buildingTypeCode == FP_BLD_SEKOLAH || buildingTypeCode == FP_BLD_KLINIK_RS) {
        const int32_t wingRoom = (buildingTypeCode == FP_BLD_SEKOLAH)
            ? ROOM_CLASSROOM
            : ((buildingTypeCode == FP_BLD_KLINIK_RS) ? ROOM_CLINIC_WARD : ROOM_OFFICE);
        // Central circulation corridor along X axis
        const float cz0 = -corrW * 0.5f;
        const float cz1 =  corrW * 0.5f;
        pushRoom(ROOM_CORRIDOR, xMin, cz0, xMax, cz1, 0.0f, cz1);
        const int32_t bays = (innerW >= 11.0f) ? 2 : 1;
        for (int32_t b = 0; b < bays; ++b) {
            const float bx0 = xMin + static_cast<float>(b) * (innerW / static_cast<float>(bays));
            const float bx1 = xMin + static_cast<float>(b + 1) * (innerW / static_cast<float>(bays));
            const float midX = (bx0 + bx1) * 0.5f;
            pushRoom(wingRoom, bx0, zMin, bx1, cz0, midX, cz0);
            pushRoom(wingRoom, bx0, cz1, bx1, zMax, midX, cz1);
        }
    } else {
        // Rumah / Apartemen / Upper Ruko: social core + corridor + private bedrooms
        if (innerW >= 6.8f) {
            const float splitX = -innerW * 0.06f;
            const float corrHalf = corrW * 0.5f;
            pushRoom(ROOM_LIVING, xMin, zMin, splitX - corrHalf, zMax, 0.0f, zMax);
            pushRoom(ROOM_CORRIDOR, splitX - corrHalf, zMin, splitX + corrHalf, zMax, splitX, zMax);
            pushRoom(ROOM_BEDROOM, splitX + corrHalf, 0.0f, xMax, zMax, splitX + corrHalf, 1.5f);
            pushRoom(ROOM_KITCHEN, splitX + corrHalf, zMin, xMax, 0.0f, splitX + corrHalf, -0.5f);
        } else {
            pushRoom(ROOM_LIVING, xMin, 0.0f, xMax, zMax, 0.0f, zMax);
            pushRoom(ROOM_BEDROOM, xMin, zMin, xMax, 0.0f, 0.0f, 0.0f);
        }
    }

    float usableArea = 0.0f;
    float corridorArea = 0.0f;
    for (int32_t r = 0; r < outRoomCount; ++r) {
        const float area = (roomX1[r] - roomX0[r]) * (roomZ1[r] - roomZ0[r]);
        usableArea += area;
        if (roomType[r] == ROOM_CORRIDOR) corridorArea += area;
        populateRoomFurniture(r, buildingTypeCode, seed);
    }

    outUsableAreaM2 = usableArea;
    outCirculationPct = (usableArea > 1e-3f) ? (corridorArea / usableArea) * 100.0f : 0.0f;
    return outItemCount;
}

} // namespace arscity::buildings
