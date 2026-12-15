#include "core/simulation/FloodSimulationKernel.hpp"
#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::simulation {

using namespace arscity::math;

void FloodSimulationKernel::configure(float worldSizeM) noexcept {
    worldSize = worldSizeM > 10.0f ? worldSizeM : 400.0f;
    cellSize = worldSize / static_cast<float>(FLOOD_GRID_DIM);
    lastRainfallMmHr = 0.0f;
    for (int32_t i = 0; i < FLOOD_CELL_COUNT; ++i) {
        groundY[i] = 0.0f;
        waterDepth[i] = 0.0f;
        nextWaterDepth[i] = 0.0f;
        infiltrationRate[i] = 0.0025f;
        drainSink[i] = 0.0f;
        fluxL[i] = 0.0f;
        fluxR[i] = 0.0f;
        fluxT[i] = 0.0f;
        fluxB[i] = 0.0f;
    }
    outMaxDepthM = 0.0f;
    outFloodedAreaM2 = 0.0f;
    outTotalVolumeM3 = 0.0f;
    outFloodedCellCount = 0;
}

void FloodSimulationKernel::syncGroundFromTerrain(const terrain::TerrainKernel* terrain) noexcept {
    if (!terrain || !terrain->hasHeightfield) {
        for (int32_t i = 0; i < FLOOD_CELL_COUNT; ++i) {
            groundY[i] = 0.0f;
        }
        return;
    }

    const float half = worldSize * 0.5f;
    const float invDenom = 1.0f / static_cast<float>(FLOOD_GRID_DIM - 1);
    for (int32_t r = 0; r < FLOOD_GRID_DIM; ++r) {
        const float wz = -half + (static_cast<float>(r) * invDenom) * worldSize;
        for (int32_t c = 0; c < FLOOD_GRID_DIM; ++c) {
            const float wx = -half + (static_cast<float>(c) * invDenom) * worldSize;
            groundY[r * FLOOD_GRID_DIM + c] = terrain->getHeightAt(wx, wz);
        }
    }
}

void FloodSimulationKernel::resetHydrologyModifiers() noexcept {
    for (int32_t i = 0; i < FLOOD_CELL_COUNT; ++i) {
        infiltrationRate[i] = 0.0025f;
        drainSink[i] = 0.0f;
    }
}

void FloodSimulationKernel::setCellHydrology(
    int32_t col,
    int32_t row,
    float infilRate,
    float drainBonus
) noexcept {
    if (col < 0 || col >= FLOOD_GRID_DIM || row < 0 || row >= FLOOD_GRID_DIM) return;
    const int32_t idx = row * FLOOD_GRID_DIM + col;
    infiltrationRate[idx] = maxf(0.0f, infilRate);
    drainSink[idx] = maxf(0.0f, drainBonus);
}

void FloodSimulationKernel::applyLotKdhModifier(
    float cx,
    float cz,
    float halfW,
    float halfL,
    float kdhRatio
) noexcept {
    const float half = worldSize * 0.5f;
    const float invDenom = 1.0f / static_cast<float>(FLOOD_GRID_DIM - 1);
    const float safeHw = maxf(2.0f, halfW);
    const float safeHl = maxf(2.0f, halfL);

    float infil = 0.0025f;
    if (kdhRatio < 0.15f) {
        infil = 0.0002f; // Impermeable low-KDH parcel retains surface water longer
    } else if (kdhRatio < 0.25f) {
        infil = 0.0022f;
    } else if (kdhRatio < 0.35f) {
        infil = 0.0055f;
    } else {
        infil = 0.0095f; // High-KDH bioretention garden absorbs rapidly
    }

    const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((cx - safeHw + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1))));
    const int32_t maxCol = mini(FLOOD_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(((cx + safeHw + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1)) + 1.0f));
    const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((cz - safeHl + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1))));
    const int32_t maxRow = mini(FLOOD_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(((cz + safeHl + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1)) + 1.0f));

    for (int32_t r = minRow; r <= maxRow; ++r) {
        const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
        if (absf(wz - cz) > safeHl) continue;
        for (int32_t c = minCol; c <= maxCol; ++c) {
            const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
            if (absf(wx - cx) > safeHw) continue;
            infiltrationRate[r * FLOOD_GRID_DIM + c] = infil;
        }
    }
}

void FloodSimulationKernel::addDrainageCorridor(
    float ax,
    float az,
    float bx,
    float bz,
    float radiusM,
    float drainRate
) noexcept {
    const float half = worldSize * 0.5f;
    const float invDenom = 1.0f / static_cast<float>(FLOOD_GRID_DIM - 1);
    const float safeR = maxf(2.0f, radiusM);
    const float safeRate = maxf(0.0f, drainRate);

    const float minX = minf(ax, bx) - safeR;
    const float maxX = maxf(ax, bx) + safeR;
    const float minZ = minf(az, bz) - safeR;
    const float maxZ = maxf(az, bz) + safeR;

    const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((minX + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1))));
    const int32_t maxCol = mini(FLOOD_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(((maxX + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1)) + 1.0f));
    const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((minZ + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1))));
    const int32_t maxRow = mini(FLOOD_GRID_DIM - 1, static_cast<int32_t>(floorf_fast(((maxZ + half) / worldSize) * static_cast<float>(FLOOD_GRID_DIM - 1)) + 1.0f));

    for (int32_t r = minRow; r <= maxRow; ++r) {
        const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
        for (int32_t c = minCol; c <= maxCol; ++c) {
            const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
            const float d = pointToSegmentDist2D(wx, wz, ax, az, bx, bz);
            if (d <= safeR) {
                const float falloff = 1.0f - (d / safeR) * 0.4f;
                drainSink[r * FLOOD_GRID_DIM + c] += safeRate * falloff;
            }
        }
    }
}

void FloodSimulationKernel::clearWater() noexcept {
    for (int32_t i = 0; i < FLOOD_CELL_COUNT; ++i) {
        waterDepth[i] = 0.0f;
        nextWaterDepth[i] = 0.0f;
        fluxL[i] = 0.0f;
        fluxR[i] = 0.0f;
        fluxT[i] = 0.0f;
        fluxB[i] = 0.0f;
    }
    outMaxDepthM = 0.0f;
    outFloodedAreaM2 = 0.0f;
    outTotalVolumeM3 = 0.0f;
    outFloodedCellCount = 0;
}

void FloodSimulationKernel::step(
    float dtSec,
    float rainfallMmHr,
    float drainageMultiplier
) noexcept {
    const float dt = clampf(dtSec, 0.001f, 0.10f);
    const float rainMm = maxf(0.0f, rainfallMmHr);
    const float drainMul = maxf(0.0f, drainageMultiplier);
    lastRainfallMmHr = rainMm;

    // Interactive rainfall amplification (18x real-time scale so 60-120 mm/hr storms visibly pool within seconds)
    const float rainAdd = (rainMm / 3600000.0f) * dt * 18.0f * 100.0f;
    // Wait: keep formula clean and physically proportional: 100mm/hr = 0.10 m/hr. Scaled 180x = 0.005 m/s -> pools 0.25m in ~50s!
    // Use exact factor from plan calibrated cleanly: (rainMm / 3600.0f) * 0.001f * 18.0f * 10.0f
    const float effectiveRainAdd = (rainMm * 0.001f / 3600.0f) * dt * 180.0f;
    (void)rainAdd;

    // 1. Add rain, apply infiltration + drainage sinks, and compute outgoing pipe fluxes
    const float gFactor = 4.5f * dt;
    const float damping = 0.86f;
    const float dryEvapVal = (rainMm <= 0.1f) ? 0.015f : 0.0f;

#if defined(__wasm_simd128__)
    {
        const v128_t vZero = wasm_f32x4_splat(0.0f);
        const v128_t vRain = wasm_f32x4_splat(effectiveRainAdd);
        const v128_t vDrainMul = wasm_f32x4_splat(drainMul);
        const v128_t vDt = wasm_f32x4_splat(dt);
        const v128_t vDryEvap = wasm_f32x4_splat(dryEvapVal);
        const v128_t vSeaThresh = wasm_f32x4_splat(-0.25f);
        const v128_t vSeaDrainVal = wasm_f32x4_splat(0.025f);
        for (int32_t i = 0; i + 4 <= FLOOD_CELL_COUNT; i += 4) {
            const v128_t gV = wasm_v128_load(groundY + i);
            const v128_t dV = wasm_f32x4_add(wasm_v128_load(waterDepth + i), vRain);
            const v128_t infilV = wasm_v128_load(infiltrationRate + i);
            const v128_t drainV = wasm_f32x4_mul(wasm_v128_load(drainSink + i), vDrainMul);
            const v128_t seaMask = wasm_f32x4_lt(gV, vSeaThresh);
            const v128_t seaDrainV = wasm_v128_and(seaMask, vSeaDrainVal);
            const v128_t lossRate = wasm_f32x4_add(wasm_f32x4_add(infilV, drainV), wasm_f32x4_add(seaDrainV, vDryEvap));
            const v128_t nextD = wasm_f32x4_max(vZero, wasm_f32x4_sub(dV, wasm_f32x4_mul(lossRate, vDt)));
            wasm_v128_store(waterDepth + i, nextD);
        }
    }
#else
    for (int32_t r = 0; r < FLOOD_GRID_DIM; ++r) {
        for (int32_t c = 0; c < FLOOD_GRID_DIM; ++c) {
            const int32_t idx = r * FLOOD_GRID_DIM + c;
            float d = waterDepth[idx] + effectiveRainAdd;
            // Below open sea/river level (groundY < -0.25m) acts as natural open basin outflow
            const float seaDrain = (groundY[idx] < -0.25f) ? 0.025f : 0.0f;
            const float sinkLoss = (infiltrationRate[idx] + drainSink[idx] * drainMul + seaDrain + dryEvapVal) * dt;
            d = maxf(0.0f, d - sinkLoss);
            waterDepth[idx] = d;
        }
    }
#endif

    for (int32_t r = 0; r < FLOOD_GRID_DIM; ++r) {
        for (int32_t c = 0; c < FLOOD_GRID_DIM; ++c) {
            const int32_t idx = r * FLOOD_GRID_DIM + c;
            const float d = waterDepth[idx];
            if (d <= 1e-5f) {
                fluxL[idx] = fluxR[idx] = fluxT[idx] = fluxB[idx] = 0.0f;
                continue;
            }

            const float h = groundY[idx] + d;
            float fL = (c > 0) ? maxf(0.0f, fluxL[idx] * damping + gFactor * (h - (groundY[idx - 1] + waterDepth[idx - 1]))) : 0.0f;
            float fR = (c < FLOOD_GRID_DIM - 1) ? maxf(0.0f, fluxR[idx] * damping + gFactor * (h - (groundY[idx + 1] + waterDepth[idx + 1]))) : 0.0f;
            float fT = (r > 0) ? maxf(0.0f, fluxT[idx] * damping + gFactor * (h - (groundY[idx - FLOOD_GRID_DIM] + waterDepth[idx - FLOOD_GRID_DIM]))) : 0.0f;
            float fB = (r < FLOOD_GRID_DIM - 1) ? maxf(0.0f, fluxB[idx] * damping + gFactor * (h - (groundY[idx + FLOOD_GRID_DIM] + waterDepth[idx + FLOOD_GRID_DIM]))) : 0.0f;

            const float outSum = fL + fR + fT + fB;
            if (outSum * dt > d && outSum > 1e-8f) {
                const float k = d / (outSum * dt + 1e-7f);
                fL *= k;
                fR *= k;
                fT *= k;
                fB *= k;
            }

            fluxL[idx] = fL;
            fluxR[idx] = fR;
            fluxT[idx] = fT;
            fluxB[idx] = fB;
        }
    }

    // 2. Mass-conserving depth update + aggregate telemetry
    const float cellArea = cellSize * cellSize;
    float maxDepth = 0.0f;
    float totalVol = 0.0f;
    int32_t floodedCells = 0;

    for (int32_t r = 0; r < FLOOD_GRID_DIM; ++r) {
        for (int32_t c = 0; c < FLOOD_GRID_DIM; ++c) {
            const int32_t idx = r * FLOOD_GRID_DIM + c;
            const float inL = (c > 0) ? fluxR[idx - 1] : 0.0f;
            const float inR = (c < FLOOD_GRID_DIM - 1) ? fluxL[idx + 1] : 0.0f;
            const float inT = (r > 0) ? fluxB[idx - FLOOD_GRID_DIM] : 0.0f;
            const float inB = (r < FLOOD_GRID_DIM - 1) ? fluxT[idx + FLOOD_GRID_DIM] : 0.0f;

            const float outSum = fluxL[idx] + fluxR[idx] + fluxT[idx] + fluxB[idx];
            const float inSum = inL + inR + inT + inB;
            float nextD = maxf(0.0f, waterDepth[idx] + (inSum - outSum) * dt);
            if (!(nextD >= 0.0f)) nextD = 0.0f; // NaN guard
            nextWaterDepth[idx] = nextD;

            if (nextD > maxDepth) maxDepth = nextD;
            totalVol += nextD * cellArea;
            if (nextD > 0.03f && groundY[idx] >= -0.25f) {
                floodedCells++;
            }
        }
    }

#if defined(__wasm_simd128__)
    for (int32_t i = 0; i + 4 <= FLOOD_CELL_COUNT; i += 4) {
        wasm_v128_store(waterDepth + i, wasm_v128_load(nextWaterDepth + i));
    }
#else
    for (int32_t i = 0; i < FLOOD_CELL_COUNT; ++i) {
        waterDepth[i] = nextWaterDepth[i];
    }
#endif

    outMaxDepthM = maxDepth;
    outFloodedCellCount = floodedCells;
    outFloodedAreaM2 = static_cast<float>(floodedCells) * cellArea;
    outTotalVolumeM3 = totalVol;
}

float FloodSimulationKernel::getWaterDepthAt(float worldX, float worldZ) const noexcept {
    const float half = worldSize * 0.5f;
    const float normX = clampf((worldX + half) / worldSize, 0.0f, 1.0f);
    const float normZ = clampf((worldZ + half) / worldSize, 0.0f, 1.0f);

    const float colF = normX * static_cast<float>(FLOOD_GRID_DIM - 1);
    const float rowF = normZ * static_cast<float>(FLOOD_GRID_DIM - 1);
    const int32_t c0 = mini(FLOOD_GRID_DIM - 1, maxi(0, static_cast<int32_t>(floorf_fast(colF))));
    const int32_t r0 = mini(FLOOD_GRID_DIM - 1, maxi(0, static_cast<int32_t>(floorf_fast(rowF))));
    const int32_t c1 = mini(FLOOD_GRID_DIM - 1, c0 + 1);
    const int32_t r1 = mini(FLOOD_GRID_DIM - 1, r0 + 1);
    const float tx = colF - static_cast<float>(c0);
    const float tz = rowF - static_cast<float>(r0);

    const float d00 = waterDepth[r0 * FLOOD_GRID_DIM + c0];
    const float d10 = waterDepth[r0 * FLOOD_GRID_DIM + c1];
    const float d01 = waterDepth[r1 * FLOOD_GRID_DIM + c0];
    const float d11 = waterDepth[r1 * FLOOD_GRID_DIM + c1];

    const float d0 = lerpf(d00, d10, tx);
    const float d1 = lerpf(d01, d11, tx);
    return lerpf(d0, d1, tz);
}

} // namespace arscity::simulation
