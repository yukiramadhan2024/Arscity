#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::simulation {

constexpr int32_t MAX_RUNOFF_LOTS = 1024;
constexpr int32_t MAX_MITIGATION_ITEMS = 1024;
constexpr int32_t MAX_STRUCT_BLDS = 1024;

// Issue bitmask flags matching StructuralChecker.ts
constexpr uint32_t STRUCT_FLAG_EXCESSIVE_SPAN        = 1u << 0;
constexpr uint32_t STRUCT_FLAG_IRREGULAR_PLAN        = 1u << 1;
constexpr uint32_t STRUCT_FLAG_SOFT_STORY            = 1u << 2;
constexpr uint32_t STRUCT_FLAG_EXTREME_SLENDERNESS   = 1u << 3;
constexpr uint32_t STRUCT_FLAG_INADEQUATE_FOUNDATION = 1u << 4;
constexpr uint32_t STRUCT_FLAG_GROUNDWATER_SAT       = 1u << 5;
constexpr uint32_t STRUCT_FLAG_EXCESSIVE_CANTILEVER  = 1u << 6;

/**
 * Pure freestanding C++20 Stormwater Runoff, Low-KDH Puddle, SNI Structural Audit & RAB Cost Kernel.
 * Implements SNI 03-2453-2002 rational runoff hydrology and SNI 1726-2019 / SNI 2847-2019
 * seismic compliance checks in batch without heap allocations.
 */
class HydroRunoffStructuralKernel {
public:
    // Lot runoff inputs
    float lotX[MAX_RUNOFF_LOTS];
    float lotZ[MAX_RUNOFF_LOTS];
    float lotW[MAX_RUNOFF_LOTS];
    float lotL[MAX_RUNOFF_LOTS];
    float lotBuiltAreaM2[MAX_RUNOFF_LOTS];
    float lotKdhPct[MAX_RUNOFF_LOTS];
    int32_t lotWellCount[MAX_RUNOFF_LOTS];
    int32_t lotBioporeCount[MAX_RUNOFF_LOTS];
    float lotNeighborImpactM3Hr[MAX_RUNOFF_LOTS];
    int32_t lotCount = 0;

    // Blue-green mitigation items (0=retention_pond, 1=bioswale_channel)
    float mitX[MAX_MITIGATION_ITEMS];
    float mitZ[MAX_MITIGATION_ITEMS];
    uint8_t mitType[MAX_MITIGATION_ITEMS];
    int32_t mitCount = 0;

    // Per-lot runoff outputs
    float outLotFloodDepthCm[MAX_RUNOFF_LOTS];
    float outLotUnabsorbedM3[MAX_RUNOFF_LOTS];
    float outLotPuddleIntensity[MAX_RUNOFF_LOTS];
    uint8_t outLotRiskLevel[MAX_RUNOFF_LOTS]; // 0=safe, 1=warning, 2=flooded

    // Structural building inputs
    float stW[MAX_STRUCT_BLDS];
    float stL[MAX_STRUCT_BLDS];
    int32_t stFloors[MAX_STRUCT_BLDS];
    float stFloorH[MAX_STRUCT_BLDS];
    float stOverhang[MAX_STRUCT_BLDS];
    uint8_t stIsModularTimber[MAX_STRUCT_BLDS];
    uint8_t stIsSoftStoryPreset[MAX_STRUCT_BLDS];
    uint8_t stIsWaterlogged[MAX_STRUCT_BLDS];
    int32_t structCount = 0;

    // Structural outputs
    int32_t outStructScore[MAX_STRUCT_BLDS];
    uint32_t outStructFlags[MAX_STRUCT_BLDS];
    float outFoundationDepthM[MAX_STRUCT_BLDS];
    float outCostMillionsIdr[MAX_STRUCT_BLDS];

    constexpr HydroRunoffStructuralKernel() noexcept = default;

    void resetRunoff() noexcept { lotCount = 0; mitCount = 0; }
    void resetStructural() noexcept { structCount = 0; }

    int32_t addLot(
        float x, float z, float w, float l,
        float builtAreaM2, float kdhPct,
        int32_t wellCount, int32_t bioporeCount, float neighborImpactM3Hr
    ) noexcept;
    int32_t addMitigationItem(float x, float z, int32_t typeCode) noexcept;

    /**
     * Evaluates SNI 03-2453-2002 stormwater runoff, flooding depth, risk tier,
     * and Arscity v5.0 low-KDH (<15%) visual puddle intensity across all lots.
     * Returns count of lots with low-KDH puddles active.
     */
    int32_t evaluateLotsRunoff(float rainfallIntensityMmHr, float wetnessFactor) noexcept;

    int32_t addStructuralBuilding(
        float w, float l, int32_t floors, float floorH, float overhang,
        int32_t isModularTimber, int32_t isSoftStoryPreset, int32_t isWaterlogged
    ) noexcept;

    /**
     * Evaluates SNI 2847-2019 & SNI 1726-2019 structural score, issue bitmask,
     * required foundation depth, and construction RAB estimate (millions IDR).
     * Returns average city structural score.
     */
    int32_t evaluateStructuralAndCost(
        float maxAllowableSpanM,
        float maxAspectRatio,
        float maxSlendernessRatio,
        float maxCantileverM
    ) noexcept;
};

} // namespace arscity::simulation
