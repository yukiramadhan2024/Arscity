#include "core/world/CoastalWaveHydroKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void CoastalWaveHydroKernel::reset() noexcept {
    sampleCount = 0;
    outMaxCrestM = 0.0f;
    outMeanFoam = 0.0f;
    outBuoyPitchRad = 0.0f;
    outBuoyRollRad = 0.0f;
}

int32_t CoastalWaveHydroKernel::evaluateCoastalWaves(
    int32_t count,
    float timeSec,
    float windSpeedMs,
    float waveDirRad,
    float meanSeaLevelY,
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    const int32_t n = maxi(0, mini(MAX_WAVE_SAMPLES, count));
    sampleCount = n;
    if (n <= 0) {
        outMaxCrestM = 0.0f;
        outMeanFoam = 0.0f;
        return 0;
    }

    const float windFactor = clampf(windSpeedMs / 5.0f, 0.2f, 2.5f);
    // 4 directional wave trains (amplitude m, wavenumber k, angular speed, angle offset)
    const float ampBase[4] = {0.22f * windFactor, 0.11f * windFactor, 0.06f * windFactor, 0.03f * windFactor};
    const float waveK[4]   = {0.18f, 0.34f, 0.62f, 1.15f};
    const float omega[4]   = {1.35f, 1.85f, 2.50f, 3.40f};
    const float dirOff[4]  = {0.0f, 0.42f, -0.58f, 1.05f};

    float maxCrest = -1e6f;
    double sumFoam = 0.0;

    for (int32_t i = 0; i < n; ++i) {
        const float wx = sampleX[i];
        const float wz = sampleZ[i];

        // Query bathymetry water depth from TerrainKernel
        float depthScale = 1.0f;
        float foamShoal = 0.0f;
        if (terrain && terrain->hasHeightfield) {
            const float bedY = terrain->getHeightAt(wx, wz);
            const float depth = meanSeaLevelY - bedY;
            if (depth <= 0.0f) {
                depthScale = 0.08f;
                foamShoal = 0.85f; // Shoreline breaking surf foam!
            } else if (depth < 2.2f) {
                depthScale = clampf(depth / 2.2f, 0.15f, 1.0f);
                foamShoal = clampf(1.0f - depth / 1.8f, 0.0f, 0.85f);
            }
        }

        float elev = meanSeaLevelY;
        float dHx = 0.0f, dHz = 0.0f;
        for (int w = 0; w < 4; ++w) {
            const float dirX = cosf_det(waveDirRad + dirOff[w]);
            const float dirZ = sinf_det(waveDirRad + dirOff[w]);
            const float phase = (wx * dirX + wz * dirZ) * waveK[w] - timeSec * omega[w];
            const float a = ampBase[w] * depthScale;
            const float s = sinf_det(phase);
            const float c = cosf_det(phase);

            elev += a * s;
            dHx += a * waveK[w] * dirX * c;
            dHz += a * waveK[w] * dirZ * c;
        }

        const float nl = sqrtf_fast(dHx * dHx + 1.0f + dHz * dHz);
        outWaveY[i] = elev;
        outNormX[i] = -dHx / nl;
        outNormY[i] =  1.0f / nl;
        outNormZ[i] = -dHz / nl;

        const float crestDelta = elev - meanSeaLevelY;
        if (crestDelta > maxCrest) maxCrest = crestDelta;

        const float steepFoam = clampf((hypot2f(dHx, dHz) - 0.14f) * 2.5f, 0.0f, 0.70f);
        const float foam = clampf(maxf(foamShoal, steepFoam), 0.0f, 1.0f);
        outFoamFactor[i] = foam;
        sumFoam += static_cast<double>(foam);
    }

    outMaxCrestM = maxCrest;
    outMeanFoam = static_cast<float>(sumFoam / static_cast<double>(n));
    return n;
}

float CoastalWaveHydroKernel::solveFloatingBuoyancy(
    float cx, float cz, float hullLen, float hullWid,
    float timeSec, float windSpeedMs, float waveDirRad, float meanSeaLevelY
) noexcept {
    const float hl = maxf(1.0f, hullLen) * 0.5f;
    const float hw = maxf(1.0f, hullWid) * 0.5f;
    // Sample 4 hull probe points (Bow, Stern, Starboard, Port)
    sampleX[0] = cx;        sampleZ[0] = cz + hl;
    sampleX[1] = cx;        sampleZ[1] = cz - hl;
    sampleX[2] = cx + hw;   sampleZ[2] = cz;
    sampleX[3] = cx - hw;   sampleZ[3] = cz;
    evaluateCoastalWaves(4, timeSec, windSpeedMs, waveDirRad, meanSeaLevelY, nullptr);

    outBuoyPitchRad = atan2f_det(outWaveY[0] - outWaveY[1], hl * 2.0f);
    outBuoyRollRad  = atan2f_det(outWaveY[2] - outWaveY[3], hw * 2.0f);
    return (outWaveY[0] + outWaveY[1] + outWaveY[2] + outWaveY[3]) * 0.25f;
}

} // namespace arscity::world
