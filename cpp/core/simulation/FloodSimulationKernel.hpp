#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::simulation {

constexpr int32_t FLOOD_GRID_DIM = 64;
constexpr int32_t FLOOD_CELL_COUNT = FLOOD_GRID_DIM * FLOOD_GRID_DIM; // 4096 cells

/**
 * Pure C++20 2D Shallow-Water Surface Runoff & Flood Simulation Kernel.
 * Static zero-allocation arena (~144 KB):
 *   - Syncs ground elevation bilinearly from TerrainKernel
 *   - Applies per-lot KDH infiltration permeability & subsurface stormwater drainage sinks
 *   - Integrates 4-neighbor pipe-flux shallow-water flow with strict mass conservation
 */
class FloodSimulationKernel {
public:
    float worldSize = 400.0f;
    float cellSize = 400.0f / static_cast<float>(FLOOD_GRID_DIM);
    float lastRainfallMmHr = 0.0f;

    float groundY[FLOOD_CELL_COUNT];
    float waterDepth[FLOOD_CELL_COUNT];
    float nextWaterDepth[FLOOD_CELL_COUNT];
    float infiltrationRate[FLOOD_CELL_COUNT]; // m/s vertical soil absorption
    float drainSink[FLOOD_CELL_COUNT];        // m/s stormwater pipe/river removal

    float fluxL[FLOOD_CELL_COUNT];
    float fluxR[FLOOD_CELL_COUNT];
    float fluxT[FLOOD_CELL_COUNT];
    float fluxB[FLOOD_CELL_COUNT];

    float outMaxDepthM = 0.0f;
    float outFloodedAreaM2 = 0.0f;
    float outTotalVolumeM3 = 0.0f;
    int32_t outFloodedCellCount = 0;

    constexpr FloodSimulationKernel() noexcept = default;

    void configure(float worldSizeM) noexcept;
    void syncGroundFromTerrain(const terrain::TerrainKernel* terrain) noexcept;
    void resetHydrologyModifiers() noexcept;
    void setCellHydrology(int32_t col, int32_t row, float infilRate, float drainBonus) noexcept;
    void applyLotKdhModifier(float cx, float cz, float halfW, float halfL, float kdhRatio) noexcept;
    void addDrainageCorridor(float ax, float az, float bx, float bz, float radiusM, float drainRate) noexcept;
    void clearWater() noexcept;
    void step(float dtSec, float rainfallMmHr, float drainageMultiplier) noexcept;
    float getWaterDepthAt(float worldX, float worldZ) const noexcept;
};

} // namespace arscity::simulation
