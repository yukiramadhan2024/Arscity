#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_OTTV_BLDS = 256;

/**
 * Pure freestanding C++20 Indonesian SNI 6389 Overall Thermal Transfer Value (OTTV & RTTV) Envelope Kernel.
 * Evaluates wall conduction + solar radiation heat gain across N/E/S/W facades accounting for WWR,
 * overhang shading coefficient (SC), concrete/brick U-values, Roof Thermal Transfer Value (RTTV),
 * annual tropical HVAC cooling kWh, and strict SNI green threshold compliance (<= 35.0 W/m2).
 */
class BuildingThermalEnvelopeKernel {
public:
    float bldW[MAX_OTTV_BLDS], bldD[MAX_OTTV_BLDS];
    int32_t bldFloors[MAX_OTTV_BLDS];
    float bldFloorH[MAX_OTTV_BLDS];
    float bldYaw[MAX_OTTV_BLDS];
    float bldWwr[MAX_OTTV_BLDS];         // Window-to-wall ratio [0.05..0.85]
    float bldShadingCoeff[MAX_OTTV_BLDS]; // Overhang/louver SC [0.15..0.95]
    float bldWallUVal[MAX_OTTV_BLDS];     // W/(m2*K) [1.2..3.6]
    int32_t bldCount = 0;

    float outOttvWm2[MAX_OTTV_BLDS];
    float outRttvWm2[MAX_OTTV_BLDS];
    float outAnnualHvacKwh[MAX_OTTV_BLDS];
    uint8_t outSniCompliant[MAX_OTTV_BLDS];

    float outCityMeanOttv = 32.0f;
    int32_t outCompliantCount = 0;

    constexpr BuildingThermalEnvelopeKernel() noexcept = default;

    void reset() noexcept;

    int32_t addEnvelopeBuilding(
        float w, float d, int32_t floors, float floorH, float yaw,
        float wwr, float shadingCoeff, float wallUVal
    ) noexcept;

    /**
     * Evaluates SNI 6389 OTTV/RTTV & annual HVAC electricity consumption across all buildings.
     * Returns count of SNI-compliant buildings (OTTV <= 35.0 W/m2).
     */
    int32_t evaluateOttvBatch(float outdoorMeanTempC, float solarPeakWm2) noexcept;
};

} // namespace arscity::buildings
