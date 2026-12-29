#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::simulation {

constexpr int32_t CLIMATE_MAX_DIM = 128;
constexpr int32_t CLIMATE_MAX_CELLS = CLIMATE_MAX_DIM * CLIMATE_MAX_DIM; // 16384 cells
constexpr int32_t CLIMATE_MAX_BUILDINGS = 2048;
constexpr int32_t CLIMATE_MAX_TREES = 4096;
constexpr int32_t CLIMATE_MAX_RIVERS = 2048;
constexpr int32_t CLIMATE_MAX_QUERIES = 2048;

/**
 * Pure freestanding C++20 / WASM SIMD128 Unified 2D Cellular Flood Runoff & Thermal Microclimate Kernel.
 * Scales seamlessly across 400m - 2000m urban maps (adaptive 64x64 up to 128x128 cellular grids):
 * - Part 1 (Hydrology / Flood Runoff): SIMD128-accelerated 2D shallow-water pipe-flux runoff solver
 *   with KDH permeability, bioswale/sumur resapan/pipe drainage corridors, directional runoff velocity,
 *   and zero-copy 64x64 RGBA32F GPU DataTexture packing.
 * - Part 2 (Thermal Microclimate): 2D cellular Urban Heat Island + tree/river/evaporative cooling
 *   rasterizer with SIMD128 finite-difference diffusion & wind advection, PLUS exact analytical
 *   point-query batch evaluation for 100% parity with lot grass-tinting rules.
 */
class ClimateGridKernel {
public:
    float worldSize = 400.0f;
    int32_t gridDim = 64;
    int32_t cellCount = 64 * 64;
    float cellSize = 400.0f / 64.0f;
    float lastRainfallMmHr = 0.0f;

    // 2D Cellular Flood Runoff Buffers (16-byte aligned for SIMD128)
    alignas(16) float groundY[CLIMATE_MAX_CELLS];
    alignas(16) float waterDepth[CLIMATE_MAX_CELLS];
    alignas(16) float nextWaterDepth[CLIMATE_MAX_CELLS];
    alignas(16) float infiltrationRate[CLIMATE_MAX_CELLS];
    alignas(16) float drainSink[CLIMATE_MAX_CELLS];
    alignas(16) float fluxL[CLIMATE_MAX_CELLS];
    alignas(16) float fluxR[CLIMATE_MAX_CELLS];
    alignas(16) float fluxT[CLIMATE_MAX_CELLS];
    alignas(16) float fluxB[CLIMATE_MAX_CELLS];
    alignas(16) float runoffVelX[CLIMATE_MAX_CELLS];
    alignas(16) float runoffVelZ[CLIMATE_MAX_CELLS];

    // Ready-to-upload 64x64 RGBA32F buffer (R=groundY, G=waterDepth, B=runoffSpeed, A=1.0)
    alignas(16) float outFloodRgba64[64 * 64 * 4];

    // Flood telemetry outputs
    float outMaxFloodDepthM = 0.0f;
    float outFloodedAreaM2 = 0.0f;
    float outTotalFloodVolumeM3 = 0.0f;
    float outPeakRunoffSpeedMs = 0.0f;
    int32_t outFloodedCellCount = 0;

    // 2D Cellular Thermal Microclimate Buffers
    alignas(16) float thermalTempC[CLIMATE_MAX_CELLS];
    alignas(16) float thermalNextTempC[CLIMATE_MAX_CELLS];
    alignas(16) float thermalHeatSourceC[CLIMATE_MAX_CELLS];
    alignas(16) float thermalCoolingSinkC[CLIMATE_MAX_CELLS];
    uint32_t thermalGrassHex[CLIMATE_MAX_CELLS];

    // Thermal entity inputs
    float bldX[CLIMATE_MAX_BUILDINGS];
    float bldZ[CLIMATE_MAX_BUILDINGS];
    int32_t bldFloors[CLIMATE_MAX_BUILDINGS];
    int32_t bldCount = 0;

    float treeX[CLIMATE_MAX_TREES];
    float treeZ[CLIMATE_MAX_TREES];
    int32_t treeCount = 0;

    float riverX[CLIMATE_MAX_RIVERS];
    float riverZ[CLIMATE_MAX_RIVERS];
    int32_t riverCount = 0;

    // Exact point-query buffers (for 100%-parity per-lot evaluation)
    float queryX[CLIMATE_MAX_QUERIES];
    float queryZ[CLIMATE_MAX_QUERIES];
    float outQueryTempC[CLIMATE_MAX_QUERIES];
    uint32_t outQueryGrassHex[CLIMATE_MAX_QUERIES];

    // Thermal telemetry outputs
    float outMeanTempC = 28.0f;
    float outMinTempC = 28.0f;
    float outMaxTempC = 28.0f;
    int32_t outHotspotCellCount = 0;
    int32_t outCoolCellCount = 0;

    constexpr ClimateGridKernel() noexcept = default;

    static inline int32_t recommendedDimForMapSize(float worldSizeM) noexcept {
        if (worldSizeM <= 600.0f) return 64;
        if (worldSizeM <= 1200.0f) return 96;
        return 128;
    }

    static inline uint32_t classifyGrassHex(float tempC) noexcept {
        if (tempC <= 27.5f) return 0x22c55eu;
        if (tempC <= 29.0f) return 0x65a30du;
        return 0xd97706u;
    }

    /**
     * Configures map span [40m..4000m] and grid resolution [16..128] (0 = auto-select for map size).
     */
    void configure(float worldSizeM, int32_t requestedDim = 0) noexcept;

    // ---- Part 1: 2D Cellular Flood Runoff API ----
    void syncGroundFromTerrain(const terrain::TerrainKernel* terrain) noexcept;
    void resetFloodHydrology() noexcept;
    void applyLotKdh(float cx, float cz, float halfW, float halfL, float kdhRatio) noexcept;
    void addDrainageCorridor(float ax, float az, float bx, float bz, float radiusM, float drainRate) noexcept;
    void seedFloodPuddle(float worldX, float worldZ, float radiusM, float depthM) noexcept;
    void clearFloodWater() noexcept;
    void stepFlood(float dtSec, float rainfallMmHr, float drainageMultiplier) noexcept;
    void packFloodRgba64() noexcept;
    float sampleFloodDepthAt(float worldX, float worldZ) const noexcept;
    float sampleRunoffSpeedAt(float worldX, float worldZ) const noexcept;

    // ---- Part 2: 2D Cellular Thermal Microclimate API ----
    void resetThermalEntities() noexcept;
    int32_t addThermalBuilding(float x, float z, int32_t floors) noexcept;
    int32_t addThermalTree(float x, float z) noexcept;
    int32_t addThermalRiverPoint(float x, float z) noexcept;

    /**
     * Solves the 2D cellular microclimate temperature field across [gridDim x gridDim]
     * with building UHI, shade tree canopies, river corridors, optional flood evaporative cooling,
     * and SIMD128 finite-difference diffusion + wind advection. Returns cellCount.
     */
    int32_t solveThermalGrid(
        float baselineTempC,
        float tempIncreasePerFloor,
        float coolingPerTree,
        float coolingPerRiver,
        float bldRadius,
        float treeRadius,
        float riverRadius,
        float windX = 0.0f,
        float windZ = 0.0f,
        int32_t diffusionSteps = 2,
        int32_t coupleFloodCooling = 0
    ) noexcept;

    /**
     * Bilinearly samples temperature from the solved 2D cellular thermal microclimate grid.
     */
    float sampleThermalTempAt(float worldX, float worldZ) const noexcept;

    /**
     * Evaluates exact analytical microclimate temperature & grass tint hex for [0..queryCount)
     * coordinates using registered buildings, trees, and river sample points.
     */
    int32_t evaluateThermalQueries(
        int32_t queryCount,
        float baselineTempC,
        float tempIncreasePerFloor,
        float coolingPerTree,
        float coolingPerRiver,
        float bldRadius,
        float treeRadius,
        float riverRadius
    ) noexcept;
};

} // namespace arscity::simulation
