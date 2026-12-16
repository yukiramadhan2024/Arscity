#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::analysis {

constexpr int32_t MAX_ECON_BLDS = 512;
constexpr int32_t MAX_ECON_STOPS = 64;

enum EconZoneClass : int32_t {
    ECON_RESIDENTIAL = 0,
    ECON_COMMERCIAL  = 1,
    ECON_OFFICE      = 2,
    ECON_PUBLIC      = 3,
    ECON_MIXED_USE   = 4,
    ECON_GREEN       = 5,
};

/**
 * Pure freestanding C++20 Municipal Economy, Utility Demand & Transit Walkshed Kernel.
 * Aggregates construction CAPEX, OPEX, property tax yield, residential population vs jobs balance,
 * potable water demand, electrical kVA load, sewage/solid waste volumes, and 400m/800m transit coverage.
 */
class CityEconomyAndInfraKernel {
public:
    float bldX[MAX_ECON_BLDS], bldZ[MAX_ECON_BLDS];
    float bldGfaM2[MAX_ECON_BLDS];
    int32_t bldFloors[MAX_ECON_BLDS];
    int32_t bldZoneClass[MAX_ECON_BLDS];
    int32_t bldCount = 0;

    float stopX[MAX_ECON_STOPS], stopZ[MAX_ECON_STOPS];
    int32_t stopCount = 0;

    // Fiscal, Demographic & Municipal Infrastructure Outputs
    float outTotalCapexIdrM = 0.0f;
    float outAnnualTaxIdrM = 0.0f;
    float outAnnualOpexIdrM = 0.0f;
    float outEstimatedPop = 0.0f;
    float outEstimatedJobs = 0.0f;
    float outJobsHousingRatio = 0.0f;
    float outPowerPeakKva = 0.0f;
    float outWaterDemandM3Day = 0.0f;
    float outWasteKgDay = 0.0f;
    float outTransitCoveragePct = 0.0f;
    float outSustainabilityIndex = 75.0f;

    constexpr CityEconomyAndInfraKernel() noexcept = default;

    void reset() noexcept;

    int32_t addBuilding(float x, float z, float footprintM2, int32_t floors, int32_t zoneClass) noexcept;
    int32_t addTransitStop(float x, float z) noexcept;

    /**
     * Evaluates citywide municipal economy, utility demand, 400m/800m walkshed coverage,
     * and returns `outSustainabilityIndex` [0..100].
     */
    float evaluateCityEconomy(float cityGreenKdhPct, float renewableSolarKwhYr) noexcept;
};

} // namespace arscity::analysis
