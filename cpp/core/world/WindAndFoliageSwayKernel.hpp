#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::world {

constexpr int32_t MAX_WIND_BLDS = 256;
constexpr int32_t MAX_WIND_TREES = 512;

enum FoliageSwaySpecies : int32_t {
    SWAY_COCONUT_PALM  = 0,
    SWAY_HIGHLAND_PINE = 1,
    SWAY_RAIN_TREE     = 2,
    SWAY_BAMBOO_GROVE  = 3,
};

/**
 * Pure freestanding C++20 Micro-Wind Turbulence, Urban Venturi Channeling & Foliage Sway Kernel.
 * Evaluates spatial wind gusts modulated by building wake sheltering & street canyon Venturi acceleration,
 * species-calibrated crown deflection angles (bending coconut palms vs stiff highland pines),
 * leaf flutter harmonics, and canopy aerodynamic sound energy.
 */
class WindAndFoliageSwayKernel {
public:
    float bldCx[MAX_WIND_BLDS], bldCz[MAX_WIND_BLDS];
    float bldW[MAX_WIND_BLDS], bldD[MAX_WIND_BLDS], bldH[MAX_WIND_BLDS];
    int32_t bldCount = 0;

    float treeX[MAX_WIND_TREES], treeZ[MAX_WIND_TREES], treeH[MAX_WIND_TREES];
    int32_t treeSpecies[MAX_WIND_TREES];
    int32_t treeCount = 0;

    // Evaluated wind vectors & species sway deflections
    float outWindX[MAX_WIND_TREES];
    float outWindZ[MAX_WIND_TREES];
    float outBendX[MAX_WIND_TREES];
    float outBendZ[MAX_WIND_TREES];
    float outFlutterPhase[MAX_WIND_TREES];
    float outMeanSpeedMs = 3.2f;
    float outRustleDb = 36.0f;

    constexpr WindAndFoliageSwayKernel() noexcept = default;

    void reset() noexcept;
    int32_t addBuildingObstacle(float cx, float cz, float w, float d, float h) noexcept;
    int32_t addTreeSpecimen(float x, float z, float heightM, int32_t species) noexcept;

    /**
     * Evaluates instantaneous wind velocity + Venturi street channeling + species-tuned crown sway
     * at simulation `timeSec` for `baseWindMs` blowing along `windDirRad`. Returns `treeCount`.
     */
    int32_t evaluateWindField(
        float timeSec,
        float baseWindMs,
        float windDirRad,
        float weatherGustMult
    ) noexcept;
};

} // namespace arscity::world
