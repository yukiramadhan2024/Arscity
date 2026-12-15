#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::analysis {

constexpr int32_t MAX_ANALYSIS_BUILDINGS = 1024;
constexpr int32_t MAX_ANALYSIS_ROADS = 1024;
constexpr int32_t MAX_ANALYSIS_TREES = 2048;
constexpr int32_t MAX_ANALYSIS_LOTS = 1024;
constexpr int32_t MAX_INUNDATION_POINTS = 1024;

struct AnalysisBuilding {
    float x, z;
    float width, length;
    float rotationY;
    float heightM;
    float totalFloorArea;
    float roofOverhang;
    float gsbFrontM;
    float commercialEmissionDba; // 0 if non-noisy
    float doorOpenRatio;
    float riverCoolingBonusC;
    uint8_t hasCrossVent;
    uint8_t isCommercial;
    uint8_t isJogloOrHall;
};

struct AnalysisRoad {
    float midX, midZ;
    float width;
    float baseEmissionDba;
};

struct AnalysisTree {
    float x, z;
    float specificCoolingC;     // e.g. 3.2 banyan, 2.8 asam jawa, 2.5 pool, 2.4 flamboyan, 2.0 tabebuya, 1.5 pergola
    float denseAcousticDba;     // 5.0 for bamboo/banyan, 0 otherwise
    uint8_t isShadeTree;
};

struct AnalysisLot {
    float x, z;
    float kdhPercent;
    float kdbPercent;
};

/**
 * Pure C++20 Urban Environmental Physics Kernel (Zero-Allocation SoA Arena + O(1) SpatialHash).
 * Accelerates city-wide:
 *   1. Hydrological Topographic Inundation Scans (RunoffSimulator)
 *   2. SNI 03-6386-2000 Acoustic Propagation (AcousticAnalyzer)
 *   3. Tropical Thermal Comfort & Neighborhood Cellular Automata (ThermalVentilationAnalyzer)
 *   4. Solar Facade Heat & Shadow Projection (SolarAnalyzer)
 */
class UrbanAnalysisKernel {
public:
    int32_t buildingCount = 0;
    int32_t roadCount = 0;
    int32_t treeCount = 0;
    int32_t lotCount = 0;
    int32_t inundationCount = 0;

    AnalysisBuilding buildings[MAX_ANALYSIS_BUILDINGS];
    AnalysisRoad roads[MAX_ANALYSIS_ROADS];
    AnalysisTree trees[MAX_ANALYSIS_TREES];
    AnalysisLot lots[MAX_ANALYSIS_LOTS];

    // Spatial indices for O(1) 25m microclimate / acoustic neighborhood lookups
    spatial::SpatialHashGrid<MAX_ANALYSIS_TREES, 2048> treeGrid;
    spatial::SpatialHashGrid<MAX_ANALYSIS_LOTS, 1024> lotGrid;
    spatial::SpatialHashGrid<MAX_ANALYSIS_BUILDINGS, 1024> commercialGrid;

    // 1. Inundation outputs
    float inunX[MAX_INUNDATION_POINTS];
    float inunY[MAX_INUNDATION_POINTS];
    float inunZ[MAX_INUNDATION_POINTS];
    float inunDepthM[MAX_INUNDATION_POINTS];
    int32_t inunRiskCode[MAX_INUNDATION_POINTS]; // 0=low, 1=medium, 2=high

    // 2. Acoustic outputs per building
    float acRoadDba[MAX_ANALYSIS_BUILDINGS];
    float acActivityDba[MAX_ANALYSIS_BUILDINGS];
    float acGsbAttenDba[MAX_ANALYSIS_BUILDINGS];
    float acTreeBufferDba[MAX_ANALYSIS_BUILDINGS];
    float acReceivedOutdoorDba[MAX_ANALYSIS_BUILDINGS];
    float acFacadeDampingDba[MAX_ANALYSIS_BUILDINGS];
    float acIndoorDba[MAX_ANALYSIS_BUILDINGS];
    int32_t acStatusCode[MAX_ANALYSIS_BUILDINGS]; // 0=calm, 1=moderate, 2=noisy
    uint8_t acDilemmaFlag[MAX_ANALYSIS_BUILDINGS];

    // 3. Thermal outputs per building
    float thIndoorTempC[MAX_ANALYSIS_BUILDINGS];
    float thNeighborhoodCoolingC[MAX_ANALYSIS_BUILDINGS];
    float thNeighborhoodHeatC[MAX_ANALYSIS_BUILDINGS];
    float thRunoffSurplus[MAX_ANALYSIS_BUILDINGS];
    float thWaterAid[MAX_ANALYSIS_BUILDINGS];
    float thAcPowerKw[MAX_ANALYSIS_BUILDINGS];
    float thMonthlyAcCostIdr[MAX_ANALYSIS_BUILDINGS];
    int32_t thCrossVentScore[MAX_ANALYSIS_BUILDINGS];
    uint8_t thHasShadeTrees[MAX_ANALYSIS_BUILDINGS];

    // 4. Solar outputs per building
    float solNorthScore[MAX_ANALYSIS_BUILDINGS];
    float solSouthScore[MAX_ANALYSIS_BUILDINGS];
    float solEastScore[MAX_ANALYSIS_BUILDINGS];
    float solWestScore[MAX_ANALYSIS_BUILDINGS];
    float solComfortScore[MAX_ANALYSIS_BUILDINGS];
    float solShadowLenM[MAX_ANALYSIS_BUILDINGS];

    constexpr UrbanAnalysisKernel() noexcept = default;

    void reset() noexcept;
    int32_t addBuilding(const AnalysisBuilding& b) noexcept;
    int32_t addRoad(float midX, float midZ, float width, float baseEmissionDba) noexcept;
    int32_t addTree(float x, float z, float specificCoolingC, float denseAcousticDba, uint8_t isShadeTree) noexcept;
    int32_t addLot(float x, float z, float kdhPercent, float kdbPercent) noexcept;
    void buildSpatialIndices() noexcept;

    int32_t detectTopographicInundations(
        const terrain::TerrainKernel* terrain,
        float halfSize,
        float step,
        float weightedC
    ) noexcept;

    void evaluateAcousticsBatch() noexcept;
    void evaluateThermalBatch(float outdoorBaselineTempC) noexcept;
    void evaluateSolarBatch(
        float sunDirX,
        float sunDirY,
        float sunDirZ,
        float sunAltitudeRad,
        float sunIntensity,
        int32_t isDaylight
    ) noexcept;
};

} // namespace arscity::analysis
