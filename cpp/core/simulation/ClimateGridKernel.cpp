#include "core/simulation/ClimateGridKernel.hpp"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::simulation {

using namespace arscity::math;

void ClimateGridKernel::configure(float worldSizeM, int32_t requestedDim) noexcept {
    worldSize = clampf(worldSizeM, 40.0f, 4000.0f);
    const int32_t dim = (requestedDim > 0)
        ? maxi(16, mini(CLIMATE_MAX_DIM, requestedDim))
        : recommendedDimForMapSize(worldSize);
    gridDim = dim;
    cellCount = dim * dim;
    cellSize = worldSize / static_cast<float>(dim);
    lastRainfallMmHr = 0.0f;

    for (int32_t i = 0; i < cellCount; ++i) {
        groundY[i] = 0.0f;
        waterDepth[i] = 0.0f;
        nextWaterDepth[i] = 0.0f;
        infiltrationRate[i] = 0.0025f;
        drainSink[i] = 0.0f;
        fluxL[i] = 0.0f;
        fluxR[i] = 0.0f;
        fluxT[i] = 0.0f;
        fluxB[i] = 0.0f;
        runoffVelX[i] = 0.0f;
        runoffVelZ[i] = 0.0f;
        thermalTempC[i] = 28.0f;
        thermalNextTempC[i] = 28.0f;
        thermalHeatSourceC[i] = 0.0f;
        thermalCoolingSinkC[i] = 0.0f;
        thermalGrassHex[i] = 0x65a30du;
    }

    for (int32_t i = 0; i < 64 * 64 * 4; ++i) {
        outFloodRgba64[i] = 0.0f;
    }

    outMaxFloodDepthM = 0.0f;
    outFloodedAreaM2 = 0.0f;
    outTotalFloodVolumeM3 = 0.0f;
    outPeakRunoffSpeedMs = 0.0f;
    outFloodedCellCount = 0;

    outMeanTempC = 28.0f;
    outMinTempC = 28.0f;
    outMaxTempC = 28.0f;
    outHotspotCellCount = 0;
    outCoolCellCount = 0;
}

void ClimateGridKernel::syncGroundFromTerrain(const terrain::TerrainKernel* terrain) noexcept {
    if (!terrain || !terrain->hasHeightfield) {
        for (int32_t i = 0; i < cellCount; ++i) {
            groundY[i] = 0.0f;
        }
        return;
    }

    const float half = worldSize * 0.5f;
    const float invDenom = 1.0f / static_cast<float>(maxi(1, gridDim - 1));
    for (int32_t r = 0; r < gridDim; ++r) {
        const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
        for (int32_t c = 0; c < gridDim; ++c) {
            const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
            groundY[r * gridDim + c] = terrain->getHeightAt(wx, wz);
        }
    }
}

void ClimateGridKernel::resetFloodHydrology() noexcept {
    for (int32_t i = 0; i < cellCount; ++i) {
        infiltrationRate[i] = 0.0025f;
        drainSink[i] = 0.0f;
    }
}

void ClimateGridKernel::applyLotKdh(
    float cx,
    float cz,
    float halfW,
    float halfL,
    float kdhRatio
) noexcept {
    const float half = worldSize * 0.5f;
    const float denom = static_cast<float>(maxi(1, gridDim - 1));
    const float invDenom = 1.0f / denom;
    const float safeHw = maxf(2.0f, halfW);
    const float safeHl = maxf(2.0f, halfL);

    float infil = 0.0025f;
    if (kdhRatio < 0.15f) {
        infil = 0.0002f;
    } else if (kdhRatio < 0.25f) {
        infil = 0.0022f;
    } else if (kdhRatio < 0.35f) {
        infil = 0.0055f;
    } else {
        infil = 0.0095f;
    }

    const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((cx - safeHw + half) / worldSize) * denom)));
    const int32_t maxCol = mini(gridDim - 1, static_cast<int32_t>(floorf_fast(((cx + safeHw + half) / worldSize) * denom) + 1.0f));
    const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((cz - safeHl + half) / worldSize) * denom)));
    const int32_t maxRow = mini(gridDim - 1, static_cast<int32_t>(floorf_fast(((cz + safeHl + half) / worldSize) * denom) + 1.0f));

    for (int32_t r = minRow; r <= maxRow; ++r) {
        const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
        if (absf(wz - cz) > safeHl) continue;
        for (int32_t c = minCol; c <= maxCol; ++c) {
            const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
            if (absf(wx - cx) > safeHw) continue;
            infiltrationRate[r * gridDim + c] = infil;
        }
    }
}

void ClimateGridKernel::addDrainageCorridor(
    float ax,
    float az,
    float bx,
    float bz,
    float radiusM,
    float drainRate
) noexcept {
    const float half = worldSize * 0.5f;
    const float denom = static_cast<float>(maxi(1, gridDim - 1));
    const float invDenom = 1.0f / denom;
    const float safeR = maxf(2.0f, radiusM);
    const float safeRate = maxf(0.0f, drainRate);

    const float minX = minf(ax, bx) - safeR;
    const float maxX = maxf(ax, bx) + safeR;
    const float minZ = minf(az, bz) - safeR;
    const float maxZ = maxf(az, bz) + safeR;

    const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((minX + half) / worldSize) * denom)));
    const int32_t maxCol = mini(gridDim - 1, static_cast<int32_t>(floorf_fast(((maxX + half) / worldSize) * denom) + 1.0f));
    const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((minZ + half) / worldSize) * denom)));
    const int32_t maxRow = mini(gridDim - 1, static_cast<int32_t>(floorf_fast(((maxZ + half) / worldSize) * denom) + 1.0f));

    for (int32_t r = minRow; r <= maxRow; ++r) {
        const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
        for (int32_t c = minCol; c <= maxCol; ++c) {
            const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
            const float d = pointToSegmentDist2D(wx, wz, ax, az, bx, bz);
            if (d <= safeR) {
                const float falloff = 1.0f - (d / safeR) * 0.4f;
                drainSink[r * gridDim + c] += safeRate * falloff;
            }
        }
    }
}

void ClimateGridKernel::seedFloodPuddle(
    float worldX,
    float worldZ,
    float radiusM,
    float depthM
) noexcept {
    const float clampedDepth = clampf(depthM, 0.02f, 0.45f);
    const float safeR = maxf(1.0f, radiusM);
    const float half = worldSize * 0.5f;
    const float invDenom = 1.0f / static_cast<float>(maxi(1, gridDim - 1));
    const float cellArea = cellSize * cellSize;

    float maxD = 0.0f;
    float vol = 0.0f;
    int32_t cells = 0;

    for (int32_t r = 0; r < gridDim; ++r) {
        const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
        for (int32_t c = 0; c < gridDim; ++c) {
            const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
            const int32_t idx = r * gridDim + c;
            const float d = hypot2f(wx - worldX, wz - worldZ);
            if (d <= safeR && groundY[idx] >= -0.25f) {
                const float falloff = cosf_det((d / safeR) * HALF_PI);
                const float target = clampedDepth * maxf(0.25f, falloff);
                if (target > waterDepth[idx]) waterDepth[idx] = target;
            }
            if (waterDepth[idx] > maxD) maxD = waterDepth[idx];
            vol += waterDepth[idx] * cellArea;
            if (waterDepth[idx] > 0.02f && groundY[idx] >= -0.25f) cells++;
        }
    }

    outMaxFloodDepthM = maxf(outMaxFloodDepthM, maxD);
    outFloodedCellCount = maxi(outFloodedCellCount, cells);
    outFloodedAreaM2 = maxf(outFloodedAreaM2, static_cast<float>(cells) * cellArea);
    outTotalFloodVolumeM3 = maxf(outTotalFloodVolumeM3, vol);
}

void ClimateGridKernel::clearFloodWater() noexcept {
    for (int32_t i = 0; i < cellCount; ++i) {
        waterDepth[i] = 0.0f;
        nextWaterDepth[i] = 0.0f;
        fluxL[i] = 0.0f;
        fluxR[i] = 0.0f;
        fluxT[i] = 0.0f;
        fluxB[i] = 0.0f;
        runoffVelX[i] = 0.0f;
        runoffVelZ[i] = 0.0f;
    }
    for (int32_t i = 0; i < 64 * 64 * 4; ++i) {
        outFloodRgba64[i] = 0.0f;
    }
    outMaxFloodDepthM = 0.0f;
    outFloodedAreaM2 = 0.0f;
    outTotalFloodVolumeM3 = 0.0f;
    outPeakRunoffSpeedMs = 0.0f;
    outFloodedCellCount = 0;
}

void ClimateGridKernel::stepFlood(
    float dtSec,
    float rainfallMmHr,
    float drainageMultiplier
) noexcept {
    const float dt = clampf(dtSec, 0.001f, 0.10f);
    const float rainMm = maxf(0.0f, rainfallMmHr);
    const float drainMul = maxf(0.0f, drainageMultiplier);
    lastRainfallMmHr = rainMm;

    const float effectiveRainAdd = (rainMm * 0.001f / 3600.0f) * dt * 180.0f;
    const float gFactor = 4.5f * dt;
    const float damping = 0.86f;
    const float dryEvapVal = (rainMm <= 0.1f) ? 0.015f : 0.0f;
    const int32_t n = cellCount;

    // 1. SIMD128 4-wide rainfall + infiltration + drainage + open-basin outflow pass
    int32_t i = 0;
#if defined(__wasm_simd128__)
    {
        const v128_t vZero = wasm_f32x4_splat(0.0f);
        const v128_t vRain = wasm_f32x4_splat(effectiveRainAdd);
        const v128_t vDrainMul = wasm_f32x4_splat(drainMul);
        const v128_t vDt = wasm_f32x4_splat(dt);
        const v128_t vDryEvap = wasm_f32x4_splat(dryEvapVal);
        const v128_t vSeaThresh = wasm_f32x4_splat(-0.25f);
        const v128_t vSeaDrainVal = wasm_f32x4_splat(0.025f);
        for (; i + 4 <= n; i += 4) {
            const v128_t gV = wasm_v128_load(groundY + i);
            const v128_t dV = wasm_f32x4_add(wasm_v128_load(waterDepth + i), vRain);
            const v128_t infilV = wasm_v128_load(infiltrationRate + i);
            const v128_t drainV = wasm_f32x4_mul(wasm_v128_load(drainSink + i), vDrainMul);
            const v128_t seaMask = wasm_f32x4_lt(gV, vSeaThresh);
            const v128_t seaDrainV = wasm_v128_and(seaMask, vSeaDrainVal);
            const v128_t lossRate = wasm_f32x4_add(
                wasm_f32x4_add(infilV, drainV),
                wasm_f32x4_add(seaDrainV, vDryEvap)
            );
            const v128_t nextD = wasm_f32x4_max(vZero, wasm_f32x4_sub(dV, wasm_f32x4_mul(lossRate, vDt)));
            wasm_v128_store(waterDepth + i, nextD);
        }
    }
#endif
    for (; i < n; ++i) {
        const float d = waterDepth[i] + effectiveRainAdd;
        const float seaDrain = (groundY[i] < -0.25f) ? 0.025f : 0.0f;
        const float sinkLoss = (infiltrationRate[i] + drainSink[i] * drainMul + seaDrain + dryEvapVal) * dt;
        waterDepth[i] = maxf(0.0f, d - sinkLoss);
    }

    // 2. 4-neighbor shallow-water hydrostatic pipe-flux pass
    const int32_t dim = gridDim;
    for (int32_t r = 0; r < dim; ++r) {
        const int32_t rowBase = r * dim;
        for (int32_t c = 0; c < dim; ++c) {
            const int32_t idx = rowBase + c;
            const float d = waterDepth[idx];
            if (d <= 1e-5f) {
                fluxL[idx] = 0.0f;
                fluxR[idx] = 0.0f;
                fluxT[idx] = 0.0f;
                fluxB[idx] = 0.0f;
                continue;
            }

            const float h = groundY[idx] + d;
            float fL = (c > 0) ? maxf(0.0f, fluxL[idx] * damping + gFactor * (h - (groundY[idx - 1] + waterDepth[idx - 1]))) : 0.0f;
            float fR = (c < dim - 1) ? maxf(0.0f, fluxR[idx] * damping + gFactor * (h - (groundY[idx + 1] + waterDepth[idx + 1]))) : 0.0f;
            float fT = (r > 0) ? maxf(0.0f, fluxT[idx] * damping + gFactor * (h - (groundY[idx - dim] + waterDepth[idx - dim]))) : 0.0f;
            float fB = (r < dim - 1) ? maxf(0.0f, fluxB[idx] * damping + gFactor * (h - (groundY[idx + dim] + waterDepth[idx + dim]))) : 0.0f;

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

    // 3. Mass-conserving depth update, runoff velocity field & telemetry aggregation
    const float cellArea = cellSize * cellSize;
    float maxDepth = 0.0f;
    float totalVol = 0.0f;
    float peakSpeedSq = 0.0f;
    int32_t floodedCells = 0;

    for (int32_t r = 0; r < dim; ++r) {
        const int32_t rowBase = r * dim;
        for (int32_t c = 0; c < dim; ++c) {
            const int32_t idx = rowBase + c;
            const float inL = (c > 0) ? fluxR[idx - 1] : 0.0f;
            const float inR = (c < dim - 1) ? fluxL[idx + 1] : 0.0f;
            const float inT = (r > 0) ? fluxB[idx - dim] : 0.0f;
            const float inB = (r < dim - 1) ? fluxT[idx + dim] : 0.0f;

            const float outSum = fluxL[idx] + fluxR[idx] + fluxT[idx] + fluxB[idx];
            const float inSum = inL + inR + inT + inB;
            float nextD = maxf(0.0f, waterDepth[idx] + (inSum - outSum) * dt);
            if (!(nextD >= 0.0f)) nextD = 0.0f;
            nextWaterDepth[idx] = nextD;

            const float vx = (inL + fluxR[idx]) - (inR + fluxL[idx]);
            const float vz = (inT + fluxB[idx]) - (inB + fluxT[idx]);
            runoffVelX[idx] = vx;
            runoffVelZ[idx] = vz;
            const float spdSq = vx * vx + vz * vz;
            if (spdSq > peakSpeedSq) peakSpeedSq = spdSq;

            if (nextD > maxDepth) maxDepth = nextD;
            totalVol += nextD * cellArea;
            if (nextD > 0.03f && groundY[idx] >= -0.25f) {
                floodedCells++;
            }
        }
    }

    int32_t copyIdx = 0;
#if defined(__wasm_simd128__)
    for (; copyIdx + 4 <= n; copyIdx += 4) {
        wasm_v128_store(waterDepth + copyIdx, wasm_v128_load(nextWaterDepth + copyIdx));
    }
#endif
    for (; copyIdx < n; ++copyIdx) {
        waterDepth[copyIdx] = nextWaterDepth[copyIdx];
    }

    outMaxFloodDepthM = maxDepth;
    outFloodedCellCount = floodedCells;
    outFloodedAreaM2 = static_cast<float>(floodedCells) * cellArea;
    outTotalFloodVolumeM3 = totalVol;
    outPeakRunoffSpeedMs = sqrtf_fast(peakSpeedSq);
}

void ClimateGridKernel::packFloodRgba64() noexcept {
    if (gridDim == 64) {
        for (int32_t i = 0; i < 64 * 64; ++i) {
            const int32_t base = i * 4;
            outFloodRgba64[base + 0] = groundY[i];
            outFloodRgba64[base + 1] = waterDepth[i];
            outFloodRgba64[base + 2] = hypot2f(runoffVelX[i], runoffVelZ[i]);
            outFloodRgba64[base + 3] = 1.0f;
        }
        return;
    }

    const float scale = static_cast<float>(gridDim - 1) / 63.0f;
    for (int32_t r = 0; r < 64; ++r) {
        const float srcR = static_cast<float>(r) * scale;
        const int32_t r0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(srcR))));
        const int32_t r1 = mini(gridDim - 1, r0 + 1);
        const float tz = srcR - static_cast<float>(r0);

        for (int32_t c = 0; c < 64; ++c) {
            const float srcC = static_cast<float>(c) * scale;
            const int32_t c0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(srcC))));
            const int32_t c1 = mini(gridDim - 1, c0 + 1);
            const float tx = srcC - static_cast<float>(c0);

            const int32_t i00 = r0 * gridDim + c0;
            const int32_t i10 = r0 * gridDim + c1;
            const int32_t i01 = r1 * gridDim + c0;
            const int32_t i11 = r1 * gridDim + c1;

            const float g = lerpf(lerpf(groundY[i00], groundY[i10], tx), lerpf(groundY[i01], groundY[i11], tx), tz);
            const float d = lerpf(lerpf(waterDepth[i00], waterDepth[i10], tx), lerpf(waterDepth[i01], waterDepth[i11], tx), tz);
            const float vx = lerpf(lerpf(runoffVelX[i00], runoffVelX[i10], tx), lerpf(runoffVelX[i01], runoffVelX[i11], tx), tz);
            const float vz = lerpf(lerpf(runoffVelZ[i00], runoffVelZ[i10], tx), lerpf(runoffVelZ[i01], runoffVelZ[i11], tx), tz);

            const int32_t base = (r * 64 + c) * 4;
            outFloodRgba64[base + 0] = g;
            outFloodRgba64[base + 1] = d;
            outFloodRgba64[base + 2] = hypot2f(vx, vz);
            outFloodRgba64[base + 3] = 1.0f;
        }
    }
}

float ClimateGridKernel::sampleFloodDepthAt(float worldX, float worldZ) const noexcept {
    const float half = worldSize * 0.5f;
    const float normX = clampf((worldX + half) / worldSize, 0.0f, 1.0f);
    const float normZ = clampf((worldZ + half) / worldSize, 0.0f, 1.0f);

    const float denom = static_cast<float>(maxi(1, gridDim - 1));
    const float colF = normX * denom;
    const float rowF = normZ * denom;
    const int32_t c0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(colF))));
    const int32_t r0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(rowF))));
    const int32_t c1 = mini(gridDim - 1, c0 + 1);
    const int32_t r1 = mini(gridDim - 1, r0 + 1);
    const float tx = colF - static_cast<float>(c0);
    const float tz = rowF - static_cast<float>(r0);

    const float d00 = waterDepth[r0 * gridDim + c0];
    const float d10 = waterDepth[r0 * gridDim + c1];
    const float d01 = waterDepth[r1 * gridDim + c0];
    const float d11 = waterDepth[r1 * gridDim + c1];

    return lerpf(lerpf(d00, d10, tx), lerpf(d01, d11, tx), tz);
}

float ClimateGridKernel::sampleRunoffSpeedAt(float worldX, float worldZ) const noexcept {
    const float half = worldSize * 0.5f;
    const float normX = clampf((worldX + half) / worldSize, 0.0f, 1.0f);
    const float normZ = clampf((worldZ + half) / worldSize, 0.0f, 1.0f);

    const float denom = static_cast<float>(maxi(1, gridDim - 1));
    const float colF = normX * denom;
    const float rowF = normZ * denom;
    const int32_t c0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(colF))));
    const int32_t r0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(rowF))));
    const int32_t c1 = mini(gridDim - 1, c0 + 1);
    const int32_t r1 = mini(gridDim - 1, r0 + 1);
    const float tx = colF - static_cast<float>(c0);
    const float tz = rowF - static_cast<float>(r0);

    const int32_t i00 = r0 * gridDim + c0;
    const int32_t i10 = r0 * gridDim + c1;
    const int32_t i01 = r1 * gridDim + c0;
    const int32_t i11 = r1 * gridDim + c1;

    const float vx = lerpf(lerpf(runoffVelX[i00], runoffVelX[i10], tx), lerpf(runoffVelX[i01], runoffVelX[i11], tx), tz);
    const float vz = lerpf(lerpf(runoffVelZ[i00], runoffVelZ[i10], tx), lerpf(runoffVelZ[i01], runoffVelZ[i11], tx), tz);
    return hypot2f(vx, vz);
}

void ClimateGridKernel::resetThermalEntities() noexcept {
    bldCount = 0;
    treeCount = 0;
    riverCount = 0;
}

int32_t ClimateGridKernel::addThermalBuilding(float x, float z, int32_t floors) noexcept {
    if (bldCount >= CLIMATE_MAX_BUILDINGS) return -1;
    const int32_t idx = bldCount++;
    bldX[idx] = x;
    bldZ[idx] = z;
    bldFloors[idx] = maxi(1, floors);
    return idx;
}

int32_t ClimateGridKernel::addThermalTree(float x, float z) noexcept {
    if (treeCount >= CLIMATE_MAX_TREES) return -1;
    const int32_t idx = treeCount++;
    treeX[idx] = x;
    treeZ[idx] = z;
    return idx;
}

int32_t ClimateGridKernel::addThermalRiverPoint(float x, float z) noexcept {
    if (riverCount >= CLIMATE_MAX_RIVERS) return -1;
    const int32_t idx = riverCount++;
    riverX[idx] = x;
    riverZ[idx] = z;
    return idx;
}

int32_t ClimateGridKernel::solveThermalGrid(
    float baselineTempC,
    float tempIncreasePerFloor,
    float coolingPerTree,
    float coolingPerRiver,
    float bldRadius,
    float treeRadius,
    float riverRadius,
    float windX,
    float windZ,
    int32_t diffusionSteps,
    int32_t coupleFloodCooling
) noexcept {
    const int32_t dim = gridDim;
    const int32_t n = cellCount;
    const float half = worldSize * 0.5f;
    const float denom = static_cast<float>(maxi(1, dim - 1));
    const float invDenom = 1.0f / denom;

    const float safeBldR = maxf(1.0f, bldRadius);
    const float safeTreeR = maxf(1.0f, treeRadius);
    const float safeRiverR = maxf(1.0f, riverRadius);
    const float safeBldRSq = safeBldR * safeBldR;
    const float safeTreeRSq = safeTreeR * safeTreeR;
    const float safeRiverRSq = safeRiverR * safeRiverR;
    const float riverSentinel = safeRiverRSq + 1.0f;

    // 1. Reset forcing accumulators (reuse thermalNextTempC as scratch for nearest river distSq)
    for (int32_t i = 0; i < n; ++i) {
        thermalHeatSourceC[i] = 0.0f;
        thermalCoolingSinkC[i] = 0.0f;
        thermalNextTempC[i] = riverSentinel;
    }

    // 2. Rasterize building UHI sources onto local cell windows
    for (int32_t b = 0; b < bldCount; ++b) {
        const float bx = bldX[b];
        const float bz = bldZ[b];
        const float heatPeak = static_cast<float>(bldFloors[b]) * tempIncreasePerFloor;
        const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((bx - safeBldR + half) / worldSize) * denom)));
        const int32_t maxCol = mini(dim - 1, static_cast<int32_t>(floorf_fast(((bx + safeBldR + half) / worldSize) * denom) + 1.0f));
        const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((bz - safeBldR + half) / worldSize) * denom)));
        const int32_t maxRow = mini(dim - 1, static_cast<int32_t>(floorf_fast(((bz + safeBldR + half) / worldSize) * denom) + 1.0f));

        for (int32_t r = minRow; r <= maxRow; ++r) {
            const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
            const float dz = wz - bz;
            const float dzSq = dz * dz;
            if (dzSq > safeBldRSq) continue;
            const int32_t rowBase = r * dim;
            for (int32_t c = minCol; c <= maxCol; ++c) {
                const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
                const float dx = wx - bx;
                const float dSq = dx * dx + dzSq;
                if (dSq <= safeBldRSq) {
                    const float falloff = 1.0f - sqrtf_fast(dSq) / safeBldR;
                    thermalHeatSourceC[rowBase + c] += heatPeak * falloff;
                }
            }
        }
    }

    // 3. Rasterize shade tree canopy cooling sinks onto local cell windows
    for (int32_t t = 0; t < treeCount; ++t) {
        const float tx = treeX[t];
        const float tz = treeZ[t];
        const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((tx - safeTreeR + half) / worldSize) * denom)));
        const int32_t maxCol = mini(dim - 1, static_cast<int32_t>(floorf_fast(((tx + safeTreeR + half) / worldSize) * denom) + 1.0f));
        const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((tz - safeTreeR + half) / worldSize) * denom)));
        const int32_t maxRow = mini(dim - 1, static_cast<int32_t>(floorf_fast(((tz + safeTreeR + half) / worldSize) * denom) + 1.0f));

        for (int32_t r = minRow; r <= maxRow; ++r) {
            const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
            const float dz = wz - tz;
            const float dzSq = dz * dz;
            if (dzSq > safeTreeRSq) continue;
            const int32_t rowBase = r * dim;
            for (int32_t c = minCol; c <= maxCol; ++c) {
                const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
                const float dx = wx - tx;
                const float dSq = dx * dx + dzSq;
                if (dSq <= safeTreeRSq) {
                    const float falloff = 1.0f - sqrtf_fast(dSq) / safeTreeR;
                    thermalCoolingSinkC[rowBase + c] += coolingPerTree * falloff;
                }
            }
        }
    }

    // 4. Rasterize nearest river corridor distance per cell
    for (int32_t rv = 0; rv < riverCount; ++rv) {
        const float rx = riverX[rv];
        const float rz = riverZ[rv];
        const int32_t minCol = maxi(0, static_cast<int32_t>(floorf_fast(((rx - safeRiverR + half) / worldSize) * denom)));
        const int32_t maxCol = mini(dim - 1, static_cast<int32_t>(floorf_fast(((rx + safeRiverR + half) / worldSize) * denom) + 1.0f));
        const int32_t minRow = maxi(0, static_cast<int32_t>(floorf_fast(((rz - safeRiverR + half) / worldSize) * denom)));
        const int32_t maxRow = mini(dim - 1, static_cast<int32_t>(floorf_fast(((rz + safeRiverR + half) / worldSize) * denom) + 1.0f));

        for (int32_t r = minRow; r <= maxRow; ++r) {
            const float wz = -half + static_cast<float>(r) * invDenom * worldSize;
            const float dz = wz - rz;
            const float dzSq = dz * dz;
            if (dzSq > safeRiverRSq) continue;
            const int32_t rowBase = r * dim;
            for (int32_t c = minCol; c <= maxCol; ++c) {
                const float wx = -half + static_cast<float>(c) * invDenom * worldSize;
                const float dx = wx - rx;
                const float dSq = dx * dx + dzSq;
                const int32_t idx = rowBase + c;
                if (dSq < thermalNextTempC[idx]) {
                    thermalNextTempC[idx] = dSq;
                }
            }
        }
    }

    // 5. Combine baseline + UHI - canopy cooling - river cooling - optional flood evaporative cooling
    const float invRiverR = 1.0f / safeRiverR;
    for (int32_t i = 0; i < n; ++i) {
        float riverCool = 0.0f;
        const float rDistSq = thermalNextTempC[i];
        if (rDistSq <= safeRiverRSq) {
            riverCool = coolingPerRiver * (1.0f - sqrtf_fast(rDistSq) * invRiverR);
        }
        float floodCool = 0.0f;
        if (coupleFloodCooling != 0 && waterDepth[i] > 0.02f) {
            floodCool = minf(0.6f, waterDepth[i] * 1.5f);
        }
        thermalTempC[i] = baselineTempC + thermalHeatSourceC[i] - thermalCoolingSinkC[i] - riverCool - floodCool;
    }

    // 6. 2D cellular thermal diffusion + upwind wind advection (SIMD128-accelerated interior rows)
    const int32_t steps = maxi(0, mini(8, diffusionSteps));
    const float alpha = 0.14f;
    const float advX = clampf(windX * 0.03f, -0.16f, 0.16f);
    const float advZ = clampf(windZ * 0.03f, -0.16f, 0.16f);
    const float absAdvX = absf(advX);
    const float absAdvZ = absf(advZ);
    const float wCenter = 1.0f - 4.0f * alpha - absAdvX - absAdvZ;
    const float wLeft   = alpha + maxf(0.0f, advX);
    const float wRight  = alpha + maxf(0.0f, -advX);
    const float wTop    = alpha + maxf(0.0f, advZ);
    const float wBottom = alpha + maxf(0.0f, -advZ);

    for (int32_t stepIdx = 0; stepIdx < steps; ++stepIdx) {
        // Copy border cells cleanly
        for (int32_t c = 0; c < dim; ++c) {
            thermalNextTempC[c] = thermalTempC[c];
            thermalNextTempC[(dim - 1) * dim + c] = thermalTempC[(dim - 1) * dim + c];
        }
        for (int32_t r = 1; r < dim - 1; ++r) {
            const int32_t rowBase = r * dim;
            thermalNextTempC[rowBase] = thermalTempC[rowBase];
            thermalNextTempC[rowBase + dim - 1] = thermalTempC[rowBase + dim - 1];

            int32_t c = 1;
#if defined(__wasm_simd128__)
            const v128_t vWC = wasm_f32x4_splat(wCenter);
            const v128_t vWL = wasm_f32x4_splat(wLeft);
            const v128_t vWR = wasm_f32x4_splat(wRight);
            const v128_t vWT = wasm_f32x4_splat(wTop);
            const v128_t vWB = wasm_f32x4_splat(wBottom);
            for (; c + 4 <= dim - 1; c += 4) {
                const int32_t idx = rowBase + c;
                const v128_t tC = wasm_v128_load(thermalTempC + idx);
                const v128_t tL = wasm_v128_load(thermalTempC + idx - 1);
                const v128_t tR = wasm_v128_load(thermalTempC + idx + 1);
                const v128_t tT = wasm_v128_load(thermalTempC + idx - dim);
                const v128_t tB = wasm_v128_load(thermalTempC + idx + dim);
                v128_t sum = wasm_f32x4_mul(vWC, tC);
                sum = wasm_f32x4_add(sum, wasm_f32x4_mul(vWL, tL));
                sum = wasm_f32x4_add(sum, wasm_f32x4_mul(vWR, tR));
                sum = wasm_f32x4_add(sum, wasm_f32x4_mul(vWT, tT));
                sum = wasm_f32x4_add(sum, wasm_f32x4_mul(vWB, tB));
                wasm_v128_store(thermalNextTempC + idx, sum);
            }
#endif
            for (; c < dim - 1; ++c) {
                const int32_t idx = rowBase + c;
                thermalNextTempC[idx] =
                    wCenter * thermalTempC[idx] +
                    wLeft   * thermalTempC[idx - 1] +
                    wRight  * thermalTempC[idx + 1] +
                    wTop    * thermalTempC[idx - dim] +
                    wBottom * thermalTempC[idx + dim];
            }
        }

        int32_t cp = 0;
#if defined(__wasm_simd128__)
        for (; cp + 4 <= n; cp += 4) {
            wasm_v128_store(thermalTempC + cp, wasm_v128_load(thermalNextTempC + cp));
        }
#endif
        for (; cp < n; ++cp) {
            thermalTempC[cp] = thermalNextTempC[cp];
        }
    }

    // 7. Classify grass hex & compute city-wide microclimate telemetry
    float sumT = 0.0f;
    float minT = 1e9f;
    float maxT = -1e9f;
    int32_t hotspots = 0;
    int32_t coolCells = 0;

    for (int32_t i = 0; i < n; ++i) {
        const float t = thermalTempC[i];
        sumT += t;
        if (t < minT) minT = t;
        if (t > maxT) maxT = t;
        if (t > 29.0f) hotspots++;
        else if (t <= 27.5f) coolCells++;
        thermalGrassHex[i] = classifyGrassHex(t);
    }

    outMeanTempC = (n > 0) ? (sumT / static_cast<float>(n)) : baselineTempC;
    outMinTempC = (n > 0) ? minT : baselineTempC;
    outMaxTempC = (n > 0) ? maxT : baselineTempC;
    outHotspotCellCount = hotspots;
    outCoolCellCount = coolCells;
    return n;
}

float ClimateGridKernel::sampleThermalTempAt(float worldX, float worldZ) const noexcept {
    const float half = worldSize * 0.5f;
    const float normX = clampf((worldX + half) / worldSize, 0.0f, 1.0f);
    const float normZ = clampf((worldZ + half) / worldSize, 0.0f, 1.0f);

    const float denom = static_cast<float>(maxi(1, gridDim - 1));
    const float colF = normX * denom;
    const float rowF = normZ * denom;
    const int32_t c0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(colF))));
    const int32_t r0 = mini(gridDim - 1, maxi(0, static_cast<int32_t>(floorf_fast(rowF))));
    const int32_t c1 = mini(gridDim - 1, c0 + 1);
    const int32_t r1 = mini(gridDim - 1, r0 + 1);
    const float tx = colF - static_cast<float>(c0);
    const float tz = rowF - static_cast<float>(r0);

    const float t00 = thermalTempC[r0 * gridDim + c0];
    const float t10 = thermalTempC[r0 * gridDim + c1];
    const float t01 = thermalTempC[r1 * gridDim + c0];
    const float t11 = thermalTempC[r1 * gridDim + c1];

    return lerpf(lerpf(t00, t10, tx), lerpf(t01, t11, tx), tz);
}

int32_t ClimateGridKernel::evaluateThermalQueries(
    int32_t queryCount,
    float baselineTempC,
    float tempIncreasePerFloor,
    float coolingPerTree,
    float coolingPerRiver,
    float bldRadius,
    float treeRadius,
    float riverRadius
) noexcept {
    const int32_t n = maxi(0, mini(CLIMATE_MAX_QUERIES, queryCount));
    const float safeBldR = maxf(0.1f, bldRadius);
    const float safeTreeR = maxf(0.1f, treeRadius);
    const float safeRiverR = maxf(0.1f, riverRadius);
    const float safeBldRSq = safeBldR * safeBldR;
    const float safeTreeRSq = safeTreeR * safeTreeR;
    const float safeRiverRSq = safeRiverR * safeRiverR;

    for (int32_t q = 0; q < n; ++q) {
        const float qx = queryX[q];
        const float qz = queryZ[q];
        float temp = baselineTempC;

        for (int32_t b = 0; b < bldCount; ++b) {
            const float dx = bldX[b] - qx;
            const float dz = bldZ[b] - qz;
            const float dSq = dx * dx + dz * dz;
            if (dSq <= safeBldRSq) {
                const float falloff = 1.0f - sqrtf_fast(dSq) / safeBldR;
                temp += static_cast<float>(bldFloors[b]) * tempIncreasePerFloor * falloff;
            }
        }

        for (int32_t t = 0; t < treeCount; ++t) {
            const float dx = treeX[t] - qx;
            const float dz = treeZ[t] - qz;
            const float dSq = dx * dx + dz * dz;
            if (dSq <= safeTreeRSq) {
                const float falloff = 1.0f - sqrtf_fast(dSq) / safeTreeR;
                temp -= coolingPerTree * falloff;
            }
        }

        float nearestRiverSq = safeRiverRSq + 1.0f;
        for (int32_t rv = 0; rv < riverCount; ++rv) {
            const float dx = riverX[rv] - qx;
            const float dz = riverZ[rv] - qz;
            const float dSq = dx * dx + dz * dz;
            if (dSq < nearestRiverSq) {
                nearestRiverSq = dSq;
            }
        }
        if (nearestRiverSq <= safeRiverRSq) {
            const float falloff = 1.0f - sqrtf_fast(nearestRiverSq) / safeRiverR;
            temp -= coolingPerRiver * falloff;
        }

        outQueryTempC[q] = temp;
        outQueryGrassHex[q] = classifyGrassHex(temp);
    }

    return n;
}

} // namespace arscity::simulation
