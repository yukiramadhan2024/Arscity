#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::analysis {

constexpr int32_t MAX_SOLAR_BLDS = 512;

/**
 * Pure freestanding C++20 Equatorial Yogyakarta Solar Ephemeris, Shadow Overlap,
 * Cross-Ventilation Wind Permeability & Composite Urban Score Kernel.
 * Evaluates (-7.7956 S, 110.3695 E) solar position, clear-sky irradiance (W/m2),
 * annual PV energy & carbon savings, 2.5D OBB shadow overlap ratio across urban blocks,
 * tropical breeze corridor porosity, and unified City Score [0..100].
 */
class SolarVentilationScoreKernel {
public:
    // City building blocks input
    float bldCx[MAX_SOLAR_BLDS], bldCz[MAX_SOLAR_BLDS];
    float bldW[MAX_SOLAR_BLDS], bldD[MAX_SOLAR_BLDS];
    float bldHeight[MAX_SOLAR_BLDS];
    float bldHeatScore[MAX_SOLAR_BLDS];
    int32_t bldCount = 0;

    // Solar ephemeris outputs
    float outSolarAltDeg = 45.0f;
    float outSolarAzimDeg = 90.0f;
    float outSunVec[3]{0.0f, 1.0f, 0.0f};
    float outDniWm2 = 750.0f;
    float outDhiWm2 = 140.0f;
    float outAnnualPvKwh = 0.0f;
    float outCo2SavedTons = 0.0f;

    // Per-building thermal / shadow / ventilation outputs
    float outShadowOverlapRatio[MAX_SOLAR_BLDS];
    float outCrossVentScore[MAX_SOLAR_BLDS];
    float outNetThermalComfort[MAX_SOLAR_BLDS];

    // Citywide composite summary
    float outWindCorridorPermeability = 1.0f;
    float outCityScore = 85.0f;

    constexpr SolarVentilationScoreKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Computes exact solar altitude/azimuth/irradiance at Yogyakarta latitude (-7.7956 deg)
     * for `hourWib` [0..24] and `dayOfYear` [1..365].
     */
    void computeSolarEphemeris(float hourWib, int32_t dayOfYear, float latitudeDeg = -7.7956f) noexcept;

    /**
     * Evaluates solar irradiance, rooftop PV capacity across all `bldCount` structures,
     * mutual building shadow overlap along sun ray, tropical wind-corridor permeability,
     * and unified City Score [0..100]. Returns `outCityScore`.
     */
    float evaluateUrbanSolarVentAndScore(
        float hourWib,
        int32_t dayOfYear,
        float windAzimuthRad,
        float cityMeanKdhPct,
        float walkabilityScore
    ) noexcept;
};

} // namespace arscity::analysis
