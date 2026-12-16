#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_SOLVED_ROOMS = 64;
constexpr int32_t MAX_SOLVED_ITEMS = 256;

enum FloorplanBuildingType : int32_t {
    FP_BLD_RUMAH       = 0,
    FP_BLD_RUKO        = 1,
    FP_BLD_KANTOR      = 2,
    FP_BLD_KAFE        = 3,
    FP_BLD_MASJID      = 4,
    FP_BLD_SEKOLAH     = 5,
    FP_BLD_KLINIK_RS   = 6,
    FP_BLD_APARTEMEN   = 7,
};

enum FloorplanRoomType : int32_t {
    ROOM_LIVING      = 0,
    ROOM_BEDROOM     = 1,
    ROOM_KITCHEN     = 2,
    ROOM_BATHROOM    = 3,
    ROOM_CORRIDOR    = 4,
    ROOM_OFFICE      = 5,
    ROOM_RETAIL_CAFE = 6,
    ROOM_PRAYER_HALL = 7,
    ROOM_CLASSROOM   = 8,
    ROOM_CLINIC_WARD = 9,
};

enum FloorplanFurnitureCode : int32_t {
    FURN_SOFA_3SEAT      = 0,
    FURN_DINING_TABLE    = 1,
    FURN_BED_QUEEN       = 2,
    FURN_WARDROBE        = 3,
    FURN_KITCHEN_COUNTER = 4,
    FURN_OFFICE_DESK     = 5,
    FURN_MEETING_TABLE   = 6,
    FURN_CAFE_TABLE_SET  = 7,
    FURN_DISPLAY_RACK    = 8,
    FURN_SCHOOL_DESK     = 9,
    FURN_CLINIC_BED      = 10,
    FURN_MIHRAB_PODIUM   = 11,
};

/**
 * Pure freestanding C++20 Algorithmic Floorplan & Collision-Free Furniture Solver.
 * Partitions arbitrary building footprints via BSP into functional rooms with
 * >= 1.1m circulation corridors and doorway clearance zones, then places architectural
 * furniture verified against wall inset (>= 0.22m), doorway keepouts (>= 1.15m),
 * stairwell keepouts, and pairwise AABB non-overlap.
 */
class InteriorLayoutSolverKernel {
public:
    // Room partition table
    int32_t roomId[MAX_SOLVED_ROOMS];
    int32_t roomType[MAX_SOLVED_ROOMS];
    float roomX0[MAX_SOLVED_ROOMS];
    float roomZ0[MAX_SOLVED_ROOMS];
    float roomX1[MAX_SOLVED_ROOMS];
    float roomZ1[MAX_SOLVED_ROOMS];
    float roomDoorX[MAX_SOLVED_ROOMS];
    float roomDoorZ[MAX_SOLVED_ROOMS];
    int32_t outRoomCount = 0;

    // Placed collision-free furniture table
    int32_t itemCode[MAX_SOLVED_ITEMS];
    int32_t itemRoomId[MAX_SOLVED_ITEMS];
    float itemX[MAX_SOLVED_ITEMS];
    float itemY[MAX_SOLVED_ITEMS];
    float itemZ[MAX_SOLVED_ITEMS];
    float itemYaw[MAX_SOLVED_ITEMS];
    float itemHalfW[MAX_SOLVED_ITEMS];
    float itemHalfD[MAX_SOLVED_ITEMS];
    int32_t outItemCount = 0;

    // Diagnostics & spatial quality metrics
    float outUsableAreaM2 = 0.0f;
    float outCirculationPct = 0.0f;
    float outMinCorridorWidth = 0.0f;

    constexpr InteriorLayoutSolverKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Solves parametric floorplan rooms & collision-free furniture positions
     * for `(width x depth)` at `floorIndex` (`y = floorIndex * floorH`).
     * Returns total placed furniture count (`outItemCount`).
     */
    int32_t solveBuildingFloorplan(
        int32_t buildingTypeCode,
        float width,
        float depth,
        int32_t floorIndex,
        float floorH,
        float doorSideAngle,
        uint32_t seed
    ) noexcept;

private:
    float stairKeepoutX0 = 0.0f, stairKeepoutZ0 = 0.0f;
    float stairKeepoutX1 = 0.0f, stairKeepoutZ1 = 0.0f;
    bool hasStairKeepout = false;
    float floorLevelY = 0.0f;
    float buildingHalfW = 5.0f;
    float buildingHalfD = 4.0f;

    int32_t pushRoom(
        int32_t rType,
        float x0, float z0, float x1, float z1,
        float doorX, float doorZ
    ) noexcept;

    bool checkPlacementClear(
        int32_t rIdx,
        float cx, float cz,
        float effHalfW, float effHalfD
    ) noexcept;

    bool tryPlaceItem(
        int32_t rIdx,
        int32_t fCode,
        float cx, float cz,
        float yaw,
        float rawW, float rawD
    ) noexcept;

    void populateRoomFurniture(int32_t rIdx, int32_t bldType, uint32_t seed) noexcept;
};

} // namespace arscity::buildings
