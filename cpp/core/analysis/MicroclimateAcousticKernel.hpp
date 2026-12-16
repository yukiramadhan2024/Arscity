#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::analysis {

constexpr int32_t MAX_ENV_BUILDINGS = 1024;
constexpr int32_t MAX_ENV_TREES = 2048;
constexpr int32_t MAX_ENV_RIVERS = 1024;
constexpr int32_t MAX_ENV_ROADS = 1024;
constexpr int32_t MAX_THERMAL_QUERIES = 2048;

/**
 * Pure freestanding C++20 Microclimate Thermal Comfort, SNI Acoustic Propagation & Solar SVF Kernel.
 * Accelerates city-wide tropical heat island evaluation, logarithmic SNI 03-6386-2000 dBA summation,
 * and AABB ray-cast solar insolation / Sky View Factor scoring.
 */
class MicroclimateAcousticKernel {
public:
    // Spatial building inputs (also used for solar ray-marching & commercial noise sources)
    float bldX[MAX_ENV_BUILDINGS];
    float bldZ[MAX_ENV_BUILDINGS];
    float bldHalfW[MAX_ENV_BUILDINGS];
    float bldHalfD[MAX_ENV_BUILDINGS];
    float bldHeight[MAX_ENV_BUILDINGS];
    int32_t bldFloors[MAX_ENV_BUILDINGS];
    float bldActivityNoise[MAX_ENV_BUILDINGS]; // 0 = non-hub, >=64 dBA for busy commercial hubs
    float bldGsbM[MAX_ENV_BUILDINGS];
    uint8_t bldFacadeGlass[MAX_ENV_BUILDINGS];
    int32_t bldCount = 0;

    // Tree inputs
    float treeX[MAX_ENV_TREES];
    float treeZ[MAX_ENV_TREES];
    uint8_t treeDenseBuffer[MAX_ENV_TREES]; // 1 = bamboo / banyan acoustic screen
    int32_t treeCount = 0;

    // River curve sample points
    float riverX[MAX_ENV_RIVERS];
    float riverZ[MAX_ENV_RIVERS];
    int32_t riverCount = 0;

    // Road segment midpoints + base emission dBA + width
    float roadMidX[MAX_ENV_ROADS];
    float roadMidZ[MAX_ENV_ROADS];
    float roadWidth[MAX_ENV_ROADS];
    float roadBaseDba[MAX_ENV_ROADS];
    int32_t roadCount = 0;

    // Thermal query points & outputs
    float queryX[MAX_THERMAL_QUERIES];
    float queryZ[MAX_THERMAL_QUERIES];
    float outTempC[MAX_THERMAL_QUERIES];
    uint32_t outGrassHex[MAX_THERMAL_QUERIES];

    // Acoustic per-building outputs
    float outRoadNoiseDba[MAX_ENV_BUILDINGS];
    float outActivityNoiseDba[MAX_ENV_BUILDINGS];
    float outReceivedNoiseDba[MAX_ENV_BUILDINGS];
    float outTreeBufferDba[MAX_ENV_BUILDINGS];
    float outGsbAttenDba[MAX_ENV_BUILDINGS];
    uint8_t outSniCompliant[MAX_ENV_BUILDINGS];
    float outSolarDirectRatio[MAX_ENV_BUILDINGS];
    float outSkyViewFactor[MAX_ENV_BUILDINGS];

    constexpr MicroclimateAcousticKernel() noexcept = default;

    void resetAll() noexcept;
    int32_t addBuilding(
        float x, float z, float halfW, float halfD, float height,
        int32_t floors, float activityNoiseDba, float gsbM, int32_t isHeavyGlass
    ) noexcept;
    int32_t addTree(float x, float z, int32_t isDenseBuffer) noexcept;
    int32_t addRiverPoint(float x, float z) noexcept;
    int32_t addRoadSegment(float midX, float midZ, float width, float baseDba) noexcept;

    /**
     * Evaluates microclimate temperatures for `[0..queryCount)` query coordinates and computes
     * parcel grass tint hex (0x22c55e <= 27.5C, 0x65a30d <= 29.0C, 0xd97706 > 29.0C).
     */
    int32_t evaluateThermalPoints(
        int32_t queryCount,
        float baselineTempC,
        float tempIncreasePerFloor,
        float coolingPerTree,
        float coolingPerRiver,
        float bldRadius,
        float treeRadius,
        float riverRadius
    ) noexcept;

    /**
     * Evaluates SNI 03-6386-2000 road & commercial hub acoustics for all registered buildings.
     * Returns count of SNI compliant (<= 55 dBA) buildings.
     */
    int32_t evaluateBuildingAcoustics(float windowDampingBiasDba) noexcept;

    /**
     * Evaluates direct solar irradiance ratio & hemisphere Sky View Factor for each building
     * given sun hour [5.0 .. 19.0] WIB. Returns average solar ratio * 1000.
     */
    int32_t evaluateSolarIrradiance(float sunHourWib) noexcept;
};

} // namespace arscity::analysis
