#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::roads {

constexpr int32_t MAX_SPATIAL_ROAD_EDGES = 2048;
constexpr int32_t MAX_SPATIAL_ROAD_SEGS = 32768;
constexpr int32_t SPATIAL_GRID_DIM = 64;
constexpr float SPATIAL_GRID_HALF = 640.0f;
constexpr float SPATIAL_GRID_CELL_SIZE = 20.0f;
constexpr float SPATIAL_GRID_INV_CELL = 0.05f;
constexpr int32_t SPATIAL_GRID_CELLS = SPATIAL_GRID_DIM * SPATIAL_GRID_DIM;
constexpr int32_t MAX_SPATIAL_GRID_ENTRIES = 24576;

/**
 * Pure C++20 Road Spatial Query Kernel (Zero-Allocation Flat Arena).
 * Pre-tessellates all city road Bezier curves into flat contiguous segments with
 * a 64x64 2D Uniform Spatial Grid + per-edge AABB bounding boxes for O(1) nearest-point queries.
 */
class RoadSpatialKernel {
public:
    // Per-edge metadata
    int32_t edgeStartSeg[MAX_SPATIAL_ROAD_EDGES];
    int32_t edgeSegCount[MAX_SPATIAL_ROAD_EDGES];
    float edgeMinX[MAX_SPATIAL_ROAD_EDGES];
    float edgeMaxX[MAX_SPATIAL_ROAD_EDGES];
    float edgeMinZ[MAX_SPATIAL_ROAD_EDGES];
    float edgeMaxZ[MAX_SPATIAL_ROAD_EDGES];
    float edgeAsphaltHalfW[MAX_SPATIAL_ROAD_EDGES];
    float edgeCorridorHalfW[MAX_SPATIAL_ROAD_EDGES];
    int32_t edgeCount = 0;

    // 2D Uniform Spatial Grid (cellSize = 20m across [-640m, +640m])
    int32_t gridHead[SPATIAL_GRID_CELLS];
    int32_t gridEntryEdge[MAX_SPATIAL_GRID_ENTRIES];
    int32_t gridEntryNext[MAX_SPATIAL_GRID_ENTRIES];
    int32_t gridEntryCount = 0;
    uint32_t edgeVisitStamp[MAX_SPATIAL_ROAD_EDGES];
    uint32_t currentVisitToken = 0;
    bool gridOverflowed = false;

    // Flat contiguous segments across all edges
    float segAx[MAX_SPATIAL_ROAD_SEGS];
    float segAz[MAX_SPATIAL_ROAD_SEGS];
    float segBx[MAX_SPATIAL_ROAD_SEGS];
    float segBz[MAX_SPATIAL_ROAD_SEGS];
    float segLenSq[MAX_SPATIAL_ROAD_SEGS];
    float segInvLen[MAX_SPATIAL_ROAD_SEGS];
    float segT0[MAX_SPATIAL_ROAD_SEGS];
    float segT1[MAX_SPATIAL_ROAD_SEGS];
    int32_t segCount = 0;

    // Nearest query outputs
    int32_t outEdgeSlot = -1;
    float outDist = 0.0f;
    float outProjX = 0.0f;
    float outProjZ = 0.0f;
    float outNormX = 0.0f;
    float outNormZ = 0.0f;
    float outTanX = 0.0f;
    float outTanZ = 0.0f;
    float outT = 0.0f;
    float outAngle = 0.0f;
    float outAsphaltHalfW = 4.0f;
    float outCorridorHalfW = 4.0f;

    constexpr RoadSpatialKernel() noexcept = default;

    void reset() noexcept;

    int32_t addCubicEdge(
        float p0x, float p0z,
        float p1x, float p1z,
        float p2x, float p2z,
        float p3x, float p3z,
        float edgeLength,
        float asphaltHalfW,
        float corridorHalfW
    ) noexcept;

    int32_t addLinearEdge(
        float ax, float az,
        float bx, float bz,
        float asphaltHalfW,
        float corridorHalfW
    ) noexcept;

    int32_t queryNearestSample(
        float px,
        float pz,
        int32_t excludeEdgeSlot,
        float maxDist
    ) noexcept;

private:
    void insertEdgeIntoGrid(int32_t eSlot) noexcept;
};

} // namespace arscity::roads
