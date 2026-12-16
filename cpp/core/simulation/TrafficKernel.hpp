#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::simulation {

constexpr int32_t MAX_TRAFFIC_VEHICLES = 512;
constexpr int32_t MAX_ROAD_EDGES = 512;
constexpr int32_t MAX_ROAD_NODES = 512;
constexpr int32_t MAX_NODE_DEGREE = 8;
constexpr int32_t VEHICLE_ARCHETYPE_COUNT = 4; // 0=hatchback, 1=mpv, 2=sedan, 3=shuttle

struct TrafficRoadEdge {
    int32_t id = 0;
    int32_t startNodeIdx = -1;
    int32_t endNodeIdx = -1;
    int32_t roadTypeCode = 2; // 0=arterial, 1=collector, 2=local, 3=alley
    float width = 9.0f;
    float length = 40.0f;
    math::Vec3 cp[4];
};

struct TrafficRoadNode {
    int32_t id = 0;
    math::Vec3 pos;
    int32_t degree = 0;
    int32_t connectedEdgeIndices[MAX_NODE_DEGREE];
    int32_t lockOwnerAgentIdx = -1;
};

struct VehicleArchetypeDim {
    float length;
    float width;
    float wheelbase;
};

constexpr VehicleArchetypeDim ARCHETYPE_DIMS[VEHICLE_ARCHETYPE_COUNT] = {
    {3.65f, 1.68f, 2.34f}, // 0: hatchback
    {4.48f, 1.76f, 2.76f}, // 1: mpv
    {4.66f, 1.80f, 2.80f}, // 2: sedan
    {6.35f, 2.12f, 3.62f}, // 3: shuttle
};

/**
 * Pure C++20 GPU-Instancing Traffic AI Kernel (SoA Arena + O(1) SpatialHash).
 * Scales smoothly up to 512 active vehicles with global 3D anti-collision (12m spawn clearance,
 * 9m->6.5m forward cone braking, 4.2m hard separation, 4.0m commit guard), per-node Intersection
 * Slot Locks (6.0m radius / 7.5m stop line), 7.0s Deadlock Recovery, and front/rear axle hill pitch.
 */
class TrafficKernel {
public:
    static constexpr float SPAWN_CLEARANCE_M = 12.0f;
    static constexpr float CONE_DETECT_M = 9.0f;
    static constexpr float STOP_DISTANCE_M = 6.5f;
    static constexpr float HARD_SEPARATION_M = 4.2f;
    static constexpr float COMMIT_BARRIER_M = 4.0f;
    static constexpr float INTERSECTION_LOCK_RADIUS_M = 6.0f;
    static constexpr float STOP_LINE_OFFSET_M = 7.5f;
    static constexpr float DEADLOCK_TIMEOUT_S = 7.0f;

    int32_t nodeCount = 0;
    int32_t edgeCount = 0;
    int32_t agentCount = 0;
    int32_t simTick = 0;
    float timeOfDay = 12.0f;
    float signalClock = 0.0f;
    int32_t signalsEnabled = 1;
    int32_t hasPlayerObstacle = 0;
    float playerObsX = 0.0f;
    float playerObsY = 0.0f;
    float playerObsZ = 0.0f;
    uint8_t nodeSignalPhase[MAX_ROAD_NODES]; // 0 = EW green / NS red, 1 = NS green / EW red

    TrafficRoadNode nodes[MAX_ROAD_NODES];
    TrafficRoadEdge edges[MAX_ROAD_EDGES];

    // SoA Vehicle Agent State
    int32_t agentId[MAX_TRAFFIC_VEHICLES];
    int32_t agentKind[MAX_TRAFFIC_VEHICLES];
    int32_t agentEdgeIdx[MAX_TRAFFIC_VEHICLES];
    float agentT[MAX_TRAFFIC_VEHICLES];
    int32_t agentDir[MAX_TRAFFIC_VEHICLES];
    float agentMaxSpeed[MAX_TRAFFIC_VEHICLES];
    float agentCurSpeed[MAX_TRAFFIC_VEHICLES];
    float agentLaneOffset[MAX_TRAFFIC_VEHICLES];
    float agentPosX[MAX_TRAFFIC_VEHICLES];
    float agentPosY[MAX_TRAFFIC_VEHICLES];
    float agentPosZ[MAX_TRAFFIC_VEHICLES];
    float agentYaw[MAX_TRAFFIC_VEHICLES];
    float agentPitch[MAX_TRAFFIC_VEHICLES];
    math::Quat agentQuat[MAX_TRAFFIC_VEHICLES];
    uint8_t agentBraking[MAX_TRAFFIC_VEHICLES];
    float agentStuckTimer[MAX_TRAFFIC_VEHICLES];
    int32_t agentLockedNodeIdx[MAX_TRAFFIC_VEHICLES];
    uint8_t agentTurning[MAX_TRAFFIC_VEHICLES];
    math::Vec3 agentTurnCenter[MAX_TRAFFIC_VEHICLES];
    float agentTurnStartAng[MAX_TRAFFIC_VEHICLES];
    float agentTurnProgress[MAX_TRAFFIC_VEHICLES];
    float agentTurnRadius[MAX_TRAFFIC_VEHICLES];
    int32_t agentColorIndex[MAX_TRAFFIC_VEHICLES];

    // Contiguous zero-copy GPU InstancedMesh Matrix4 output buffers (written directly for Three.js)
    int32_t archetypeCounts[VEHICLE_ARCHETYPE_COUNT];
    float bodyMatrices[VEHICLE_ARCHETYPE_COUNT][MAX_TRAFFIC_VEHICLES * 16];
    int32_t bodyColorIndices[VEHICLE_ARCHETYPE_COUNT][MAX_TRAFFIC_VEHICLES];
    float shadowMatrices[MAX_TRAFFIC_VEHICLES * 16];
    float beamMatrices[MAX_TRAFFIC_VEHICLES * 16];

    spatial::SpatialHashGrid<MAX_TRAFFIC_VEHICLES, 1024> spatialGrid;

    constexpr TrafficKernel() noexcept = default;

    void resetRoadNetwork() noexcept;
    int32_t addNode(int32_t id, float x, float y, float z) noexcept;
    int32_t addEdge(
        int32_t id,
        int32_t startNodeIdx,
        int32_t endNodeIdx,
        int32_t roadTypeCode,
        float width,
        float length,
        const math::Vec3& p0,
        const math::Vec3& p1,
        const math::Vec3& p2,
        const math::Vec3& p3
    ) noexcept;

    int32_t rebuildAgents(int32_t targetCount, const terrain::TerrainKernel* terrain) noexcept;
    bool removeAgent(int32_t idx) noexcept;
    void setPlayerObstacle(int32_t active, float x, float y, float z) noexcept;
    void setTimeOfDay(float hour) noexcept { timeOfDay = hour; }
    void setSignalsEnabled(int32_t enabled) noexcept { signalsEnabled = enabled ? 1 : 0; }
    void step(float deltaTime, const terrain::TerrainKernel* terrain, bool buildHeadlightBeams) noexcept;
    void writeOutputMatrices(bool buildHeadlightBeams) noexcept;

private:
    float sampleSurfaceY(float x, float z, float fallbackY, const terrain::TerrainKernel* terrain) const noexcept;
    float computeLaneOffset(const TrafficRoadEdge& edge) const noexcept;
    void computeEdgeWorldPos(
        const TrafficRoadEdge& edge,
        float tRaw,
        int32_t dir,
        float laneOff,
        const terrain::TerrainKernel* terrain,
        math::Vec3& outPos,
        float& outDirX,
        float& outDirZ
    ) const noexcept;
    void applyAxleAlignedPose(
        int32_t idx,
        float cx,
        float cz,
        float dirX,
        float dirZ,
        float fallbackY,
        const terrain::TerrainKernel* terrain
    ) noexcept;
    void placeAgentOnEdge(int32_t idx, const terrain::TerrainKernel* terrain) noexcept;
    void rebuildSpatialIndex() noexcept;
    bool isPositionClear(const math::Vec3& pos, float minClearM, int32_t excludeIdx, float nodeClearM) const noexcept;
    bool wouldMoveClipAny(int32_t idx, const math::Vec3& candPos) const noexcept;
    void releaseNodeLock(int32_t idx) noexcept;
    bool relocateDeadlocked(int32_t idx, const terrain::TerrainKernel* terrain) noexcept;
};

} // namespace arscity::simulation
