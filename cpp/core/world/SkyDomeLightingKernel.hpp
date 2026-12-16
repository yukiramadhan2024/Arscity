#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::world {

constexpr int32_t MAX_SKY_STARS = 512;

enum TimeOfDayPeriod : int32_t {
    TOD_DAWN_PAGI    = 0,
    TOD_NOON_SIANG   = 1,
    TOD_DUSK_SORE    = 2,
    TOD_NIGHT_MALAM  = 3,
};

/**
 * Pure freestanding C++20 SkyDome 4-Time Gradient, Celestial Starfield & Warm Architectural Lighting Kernel.
 * Evaluates Pagi/Siang/Sore/Malam sky zenith & horizon gradients, sun/hemisphere light intensities,
 * altitude-clamped starfield coordinates (strictly Y >= 0.16 above horizon to prevent tree leak-through),
 * and 3 calibrated warm Kelvin window palettes (2700K, 2850K, 3000K; zero cyan neon).
 */
class SkyDomeLightingKernel {
public:
    // Atmospheric & lighting outputs
    float outSkyZenithRgb[3]{0.26f, 0.56f, 0.88f};
    float outSkyHorizonRgb[3]{0.83f, 0.93f, 0.98f};
    float outGroundAmbientRgb[3]{0.40f, 0.45f, 0.42f};
    float outSunColorRgb[3]{1.0f, 0.96f, 0.90f};
    float outSunIntensity = 1.85f;
    float outHemiIntensity = 0.85f;
    float outExposureEvScale = 1.0f;
    float outStarVisibility = 0.0f;
    float outWindowGlowFactor = 0.0f;
    int32_t outPeriodCode = TOD_NOON_SIANG;

    // 3 warm window Kelvin RGB triplets [3 x 3 = 9 floats] (2700K, 2850K, 3000K)
    float outWindowKelvinRgb[9]{
        1.00f, 0.72f, 0.42f,
        1.00f, 0.78f, 0.50f,
        1.00f, 0.84f, 0.58f
    };

    // Horizon-safe starfield dome coordinates
    float starPosX[MAX_SKY_STARS];
    float starPosY[MAX_SKY_STARS];
    float starPosZ[MAX_SKY_STARS];
    float starBrightness[MAX_SKY_STARS];
    int32_t outStarCount = 0;

    constexpr SkyDomeLightingKernel() noexcept = default;

    /**
     * Evaluates Pagi/Siang/Sore/Malam sky colors, sun/hemi lighting, star visibility,
     * and 17:40 - 05:45 WIB warm window glow + Kelvin tints.
     */
    void evaluateSkyLighting(float hourWib, int32_t isFoggyOrRainy, float exposureBiasEv) noexcept;

    /**
     * Generates `count` deterministic celestial star coordinates on hemisphere radius `domeRadius`
     * with normalized altitude strictly >= 0.16f so no stars leak through horizon foliage.
     */
    int32_t buildStarfieldDome(int32_t count, float domeRadius, uint32_t seed) noexcept;
};

} // namespace arscity::world
