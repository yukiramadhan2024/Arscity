#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::transit {

constexpr int32_t MAX_TRANSIT_NODES = 2048;
constexpr int32_t MAX_TRANSIT_EDGES = 8192;
constexpr int32_t MAX_TRANSIT_BLDS = 4096;
constexpr int32_t MAX_TRANSIT_STOPS = 32;

/**
 * Pure C++20 Urban Road Graph Pathfinding & BRT Walkability Kernel (Zero-Allocation Arena).
 * Runs O((V + E) log V) binary min-heap A-star, multi-source Dijkstra distance fields,
 * Catmull-Rom BRT shelter corridor placement, and 15-Minute Walkable City coverage metrics.
 */
class TransitGraphKernel {
public:
    // Nodes
    float nodeX[MAX_TRANSIT_NODES];
    float nodeY[MAX_TRANSIT_NODES];
    float nodeZ[MAX_TRANSIT_NODES];
    int32_t adjHead[MAX_TRANSIT_NODES];
    int32_t nodeCount = 0;

    // Adjacency directed entries (2 per undirected road edge)
    int32_t adjTo[MAX_TRANSIT_EDGES * 2];
    float adjWeight[MAX_TRANSIT_EDGES * 2];
    uint8_t adjIsPedestrian[MAX_TRANSIT_EDGES * 2];
    int32_t adjNext[MAX_TRANSIT_EDGES * 2];
    int32_t adjEntryCount = 0;

    // Buildings for centroid targeting & 15-min walkability coverage
    float bldX[MAX_TRANSIT_BLDS];
    float bldZ[MAX_TRANSIT_BLDS];
    uint8_t bldIsResidential[MAX_TRANSIT_BLDS];
    int32_t bldCount = 0;
    uint8_t outBldCovered[MAX_TRANSIT_BLDS];

    // Binary min-heap scratch buffers
    int32_t heapNodes[MAX_TRANSIT_NODES * 4];
    float heapF[MAX_TRANSIT_NODES * 4];
    float gScore[MAX_TRANSIT_NODES];
    int32_t cameFrom[MAX_TRANSIT_NODES];
    uint8_t closedFlags[MAX_TRANSIT_NODES];

    // Path & Dijkstra outputs
    int32_t outPathNodes[MAX_TRANSIT_NODES];
    int32_t outPathLen = 0;
    float outPathLengthM = 0.0f;
    float outNodeDistM[MAX_TRANSIT_NODES];
    int32_t sourceNodes[MAX_TRANSIT_STOPS];

    // BRT Stops & Metrics
    float stopX[MAX_TRANSIT_STOPS];
    float stopY[MAX_TRANSIT_STOPS];
    float stopZ[MAX_TRANSIT_STOPS];
    float stopYaw[MAX_TRANSIT_STOPS];
    int32_t outStopCount = 0;
    float outRouteLengthM = 0.0f;
    int32_t outTransitCoveragePct = 0;
    int32_t outWalkabilityScore = 0;
    int32_t outAvgDistanceM = 0;

    constexpr TransitGraphKernel() noexcept = default;

    void reset() noexcept;
    int32_t addNode(float x, float y, float z) noexcept;
    int32_t addEdge(int32_t nodeA, int32_t nodeB, float lengthM, int32_t isPedestrian) noexcept;
    int32_t addBuilding(float x, float z, int32_t isResidential) noexcept;

    int32_t findShortestPathAStar(int32_t startIdx, int32_t goalIdx, int32_t excludePedestrian) noexcept;
    int32_t computeMultiSourceDijkstra(int32_t sourceCount, int32_t excludePedestrian) noexcept;
    int32_t buildBrtCorridorAndWalkability(
        const arscity::terrain::TerrainKernel* terrain,
        int32_t maxStops,
        float coverageRadiusM
    ) noexcept;
};

} // namespace arscity::transit
