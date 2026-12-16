#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::world {

constexpr int32_t MAX_RAIN_PARTICLES = 2048;

enum AtmospherePresetCode : int32_t {
    ATMO_TROPICAL_SUNNY    = 0,
    ATMO_COASTAL_BREEZE    = 1,
    ATMO_HIGHLAND_MIST     = 2,
    ATMO_ARCHIPELAGO_SUNSET = 3,
    ATMO_CALDERA_SERENITY  = 4,
    ATMO_MONSOON_RAIN      = 5,
};

/**
 * Pure freestanding C++20 Atmosphere Look-Dev, Wet-Rain PBR & Weather Particle Kernel.
 * Synchronizes SkyDome horizon colors with FogExp2 aerial perspective, ramps wetnessFactor (0..1 / 4s),
 * preserves dry porous material roughness >= 0.90 when wetnessFactor == 0,
 * steps 2048 SIMD128 raindrops around camera, and synthesizes multi-biome world terrain presets.
 */
class AtmosphereWeatherKernel {
public:
    // Look-dev atmospheric outputs
    float outSunDir[3]{0.5f, 0.8f, 0.3f};
    float outZenithRgb[3]{0.28f, 0.56f, 0.88f};
    float outHorizonRgb[3]{0.82f, 0.91f, 0.98f};
    float outFogRgb[3]{0.82f, 0.91f, 0.98f};
    float outFogDensity = 0.00058f;
    float outNightGlowFactor = 0.0f;
    float outWetnessFactor = 0.0f;
    float outAsphaltRoughness = 0.92f;
    float outAlbedoDarkenScale = 1.0f;
    float outWindStrength = 0.85f;

    // Contiguous interleaved XYZ particle buffer (compatible with Three.js BufferAttribute)
    float rainPositions[MAX_RAIN_PARTICLES * 3];
    uint32_t rngState = 0x9E3779B9u;

    constexpr AtmosphereWeatherKernel() noexcept = default;

    /**
     * Evaluates synchronized sun trajectory, SkyDome horizon/FogExp2 matching,
     * streetlight night glow (17:40 - 05:45 WIB), 4s wetness transition, and wet-rain PBR roughness.
     */
    void evaluateAtmosphereState(
        float hourWib,
        int32_t presetCode,
        int32_t isRaining,
        float dtSec,
        float prevWetness
    ) noexcept;

    void initRainParticles(int32_t count, float camX, float camZ, float boxHalfSize) noexcept;

    /**
     * Advances `count` raindrops vertically and horizontally with wind drift, wrapping around camera.
     */
    int32_t stepRainParticles(
        int32_t count,
        float dtSec,
        float camX, float camY, float camZ,
        float windX, float windZ,
        float boxHalfSize
    ) noexcept;

    /**
     * Generates clean multi-biome heightfields (mainland, coastal beach, island, archipelago, mountain valley, caldera lake)
     * directly inside `terrain` and updates elevation/slope vertex biome colors.
     */
    int32_t synthesizeBiomeHeightfield(
        arscity::terrain::TerrainKernel* terrain,
        int32_t geoPresetCode,
        uint32_t seed
    ) noexcept;

private:
    float nextRand01() noexcept;
};

} // namespace arscity::world
