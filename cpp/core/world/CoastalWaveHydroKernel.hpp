#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::world {

constexpr int32_t MAX_WAVE_SAMPLES = 512;

/**
 * Pure freestanding C++20 Coastal Gerstner Ocean Wave, Shoaling Foam & Lake Ripple Kernel.
 * Evaluates 4 directional Gerstner wave trains attenuated by water bathymetry depth from TerrainKernel,
 * computes surface wave normals & coastal breaker white-foam crest factors,
 * plus moored boat/buoy heave, pitch & roll buoyancy dynamics.
 */
class CoastalWaveHydroKernel {
public:
    float sampleX[MAX_WAVE_SAMPLES], sampleZ[MAX_WAVE_SAMPLES];
    float outWaveY[MAX_WAVE_SAMPLES];
    float outNormX[MAX_WAVE_SAMPLES], outNormY[MAX_WAVE_SAMPLES], outNormZ[MAX_WAVE_SAMPLES];
    float outFoamFactor[MAX_WAVE_SAMPLES];
    int32_t sampleCount = 0;

    float outMaxCrestM = 0.0f;
    float outMeanFoam = 0.0f;
    float outBuoyPitchRad = 0.0f;
    float outBuoyRollRad = 0.0f;

    constexpr CoastalWaveHydroKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Evaluates multi-train Gerstner water height, surface normal, coastal shoaling attenuation
     * & whitewater foam factor at `sampleCount` world XZ points around `meanSeaLevelY`.
     */
    int32_t evaluateCoastalWaves(
        int32_t count,
        float timeSec,
        float windSpeedMs,
        float waveDirRad,
        float meanSeaLevelY,
        const arscity::terrain::TerrainKernel* terrain
    ) noexcept;

    /**
     * Computes instantaneous floating dock/buoy pitch & roll across hull dimensions `(hullLen x hullWid)`.
     */
    float solveFloatingBuoyancy(
        float cx, float cz, float hullLen, float hullWid,
        float timeSec, float windSpeedMs, float waveDirRad, float meanSeaLevelY
    ) noexcept;
};

} // namespace arscity::world
