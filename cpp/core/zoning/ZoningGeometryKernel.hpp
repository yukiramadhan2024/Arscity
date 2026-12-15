#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"

namespace arscity::zoning {

constexpr int32_t MAX_ZONING_OBBS = 1024;
constexpr int32_t MAX_ZONING_ROADS = 2048;
constexpr int32_t MAX_ZONING_CANDIDATES = 1024;
constexpr int32_t MAX_ZONING_LOTS = 1024;
constexpr int32_t MAX_POLY_VERTS = 64;
constexpr int32_t MAX_SPATIAL_LOTS = 512;
constexpr int32_t MAX_SPATIAL_BLDS = 1024;
constexpr int32_t MAX_SPATIAL_LOT_VERTS = 4096;
constexpr int32_t MAX_SPATIAL_BLD_VERTS = 8192;
constexpr int32_t MAX_SPATIAL_MATCHES = 4096;

struct LotSpatialDesc {
    int32_t vertOffset = 0;
    int32_t vertCount = 0;
    int32_t frontIdx = 0;
    int32_t rearIdx = 0;
    int32_t side0Idx = -1;
    int32_t side1Idx = -1;
    int32_t isParking = 0;
    float minX = 0.0f;
    float maxX = 0.0f;
    float minZ = 0.0f;
    float maxZ = 0.0f;
};

struct BldSpatialDesc {
    int32_t vertOffset = 0;
    int32_t vertCount = 0;
    int32_t floorCount = 1;
    float cx = 0.0f;
    float cz = 0.0f;
    float groundArea = 0.0f;
    float totalFloorArea = 0.0f;
    float minX = 0.0f;
    float maxX = 0.0f;
    float minZ = 0.0f;
    float maxZ = 0.0f;
};

struct OrientedBox2D {
    float cx, cz;
    float halfW, halfL;
    float cosR, sinR; // local X = (cosR, -sinR), local Z = (sinR, cosR)
    float boundRadius;
};

struct RoadClearanceSeg2D {
    float ax, az, bx, bz;
    float halfWidth;
};

struct LotComplianceInput {
    float lotAreaM2;
    float footprintAreaM2;
    float totalFloorAreaM2;
    float greenAreaM2;
    float maxKdbRatio; // e.g. 0.60
    float maxKlb;      // e.g. 1.80
    float minKdhRatio; // e.g. 0.20
};

/**
 * Pure C++20 Spatial Zoning & Parcel Geometry Kernel (Zero-Allocation Flat Arena).
 * Accelerates AutoZoningService & LotManager geometric operations:
 *   1. Exact 2D Shoelace Polygon Area, Centroid & Point-in-Polygon
 *   2. Exact 2D OBB SAT Separation Test with O(1) SpatialHash lookup
 *   3. Batch Candidate Footprint Clearance (building overlap + road GSB margin)
 *   4. Batch Lot KDB / KLB / KDH Code Compliance Evaluation
 */
class ZoningGeometryKernel {
public:
    int32_t obbCount = 0;
    int32_t roadSegCount = 0;
    int32_t candidateCount = 0;
    int32_t lotCount = 0;

    OrientedBox2D existingObbs[MAX_ZONING_OBBS];
    RoadClearanceSeg2D roadSegs[MAX_ZONING_ROADS];
    OrientedBox2D candidates[MAX_ZONING_CANDIDATES];
    float candidateGsbMargin[MAX_ZONING_CANDIDATES];
    LotComplianceInput lotInputs[MAX_ZONING_LOTS];

    // Polygon scratch buffer (flat [x0, z0, x1, z1, ...])
    float polyVerts[MAX_POLY_VERTS * 2];
    float polyOutArea = 0.0f;
    float polyOutCentroidX = 0.0f;
    float polyOutCentroidZ = 0.0f;

    // Candidate clearance outputs: 0=valid, 1=building_overlap, 2=road_intrusion, 3=both
    int32_t candidateFlags[MAX_ZONING_CANDIDATES];

    // Lot compliance outputs
    float lotKdbPct[MAX_ZONING_LOTS];
    float lotKlbActual[MAX_ZONING_LOTS];
    float lotKdhPct[MAX_ZONING_LOTS];
    int32_t lotViolationMask[MAX_ZONING_LOTS]; // bit0=KDB, bit1=KLB, bit2=KDH

    // Batch Lot-Building Spatial & GSB Evaluation buffers (Tahap 4)
    int32_t spatialLotCount = 0;
    int32_t spatialBldCount = 0;
    int32_t spatialLotVertCount = 0;
    int32_t spatialBldVertCount = 0;
    int32_t spatialMatchCount = 0;
    float spatialLotVerts[MAX_SPATIAL_LOT_VERTS * 2];
    float spatialBldVerts[MAX_SPATIAL_BLD_VERTS * 2];
    LotSpatialDesc spatialLots[MAX_SPATIAL_LOTS];
    BldSpatialDesc spatialBlds[MAX_SPATIAL_BLDS];
    int32_t spatialMatchBldIdx[MAX_SPATIAL_MATCHES];
    uint8_t spatialMatchOobFlag[MAX_SPATIAL_MATCHES]; // 0=inside, 1=OUT_OF_BOUNDS, 2=CROSS_LOTS
    int32_t spatialLotMatchOffset[MAX_SPATIAL_LOTS];
    int32_t spatialLotMatchCount[MAX_SPATIAL_LOTS];
    float spatialLotGroundArea[MAX_SPATIAL_LOTS];
    float spatialLotTotalFloorArea[MAX_SPATIAL_LOTS];
    int32_t spatialLotHighestFloor[MAX_SPATIAL_LOTS];
    float spatialLotMinGsbFront[MAX_SPATIAL_LOTS];
    float spatialLotMinGsbSide[MAX_SPATIAL_LOTS];
    float spatialLotMinGsbRear[MAX_SPATIAL_LOTS];

    spatial::SpatialHashGrid<MAX_ZONING_OBBS, 2048> obbGrid;

    constexpr ZoningGeometryKernel() noexcept = default;

    void reset() noexcept;
    int32_t addExistingOBB(float cx, float cz, float width, float length, float rotationY, float padMargin) noexcept;
    void addRoadSegment(float ax, float az, float bx, float bz, float halfWidth) noexcept;
    void clearCandidates() noexcept { candidateCount = 0; }
    int32_t addCandidateOBB(float cx, float cz, float width, float length, float rotationY, float gsbMargin) noexcept;

    void clearLots() noexcept { lotCount = 0; }
    int32_t addLotComplianceInput(const LotComplianceInput& inp) noexcept;

    void resetSpatialEval() noexcept;
    int32_t addSpatialLot(
        int32_t vertOffset,
        int32_t vertCount,
        int32_t frontIdx,
        int32_t rearIdx,
        int32_t side0Idx,
        int32_t side1Idx,
        int32_t isParking
    ) noexcept;
    int32_t addSpatialBuilding(
        int32_t vertOffset,
        int32_t vertCount,
        float cx,
        float cz,
        float groundArea,
        float totalFloorArea,
        int32_t floorCount
    ) noexcept;
    int32_t evaluateLotsSpatialBatch() noexcept;

    void computePolygonAreaAndCentroid(int32_t vertCount) noexcept;
    bool isPointInPolygon(float px, float pz, int32_t vertCount) const noexcept;

    static bool obbOverlapSAT(const OrientedBox2D& a, const OrientedBox2D& b) noexcept;
    int32_t checkCandidatesBatch() noexcept;
    int32_t evaluateLotsComplianceBatch() noexcept;
};

} // namespace arscity::zoning
