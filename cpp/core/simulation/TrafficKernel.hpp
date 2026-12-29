#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::simulation {

class FloodSimulationKernel;

constexpr int32_t MAX_TRAFFIC_VEHICLES = 512;
constexpr int32_t MAX_ROAD_EDGES = 512;
constexpr int32_t MAX_ROAD_NODES = 512;
constexpr int32_t MAX_NODE_DEGREE = 8;
constexpr int32_t MAX_PED_YIELDS = 256;
constexpr int32_t VEHICLE_ARCHETYPE_COUNT = 6; // 0=hatchback, 1=mpv, 2=sedan, 3=shuttle, 4=compact_scooter, 5=maxi_scooter
constexpr int32_t TRAFFIC_TRANSFORM_STRIDE = 9; // [x, y, z, yaw, pitch, rollLean, speed, flags, archetypeId]

constexpr uint8_t TRAFFIC_FLAG_BRAKING         = 1u << 0;
constexpr uint8_t TRAFFIC_FLAG_IN_FLOOD        = 1u << 1;
constexpr uint8_t TRAFFIC_FLAG_YIELDING_PED    = 1u << 2;
constexpr uint8_t TRAFFIC_FLAG_TURNING         = 1u << 3;
constexpr uint8_t TRAFFIC_FLAG_IS_SCOOTER      = 1u << 4;
constexpr uint8_t TRAFFIC_FLAG_YIELDING_SIGNAL = 1u << 5;

enum ApillSignalPhase : uint8_t {
    APILL_EW_GREEN  = 0, // E-W green, N-S red
    APILL_EW_YELLOW = 1, // E-W yellow (2.5s clearance), N-S red
    APILL_NS_GREEN  = 2, // N-S green, E-W red
    APILL_NS_YELLOW = 3  // N-S yellow (2.5s clearance), E-W red
};

struct TrafficRoadEdge {
    int32_t id = 0;
    int32_t startNodeIdx = -1;
    int32_t endNodeIdx = -1;
    int32_t roadTypeCode = 2; // 0=arterial, 1=collector, 2=local, 3=alley
    float width = 9.0f;
    float length = 40.0f;
    math::Vec3 cp[4];
    float startElevationOffset = 0.0f;
    float endElevationOffset = 0.0f;
};

struct TrafficRoadNode {
    int32_t id = 0;
    math::Vec3 pos;
    int32_t degree = 0;
    int32_t connectedEdgeIndices[MAX_NODE_DEGREE];
    int32_t lockOwnerAgentIdx = -1;
    float elevationOffset = 0.0f;
    uint8_t isRoundabout = 0;
};

struct VehicleArchetypeDim {
    float length;
    float width;
    float wheelbase;
    float halfLength;
    float halfWidth;
    uint8_t isScooter;
};

constexpr VehicleArchetypeDim ARCHETYPE_DIMS[VEHICLE_ARCHETYPE_COUNT] = {
    {3.65f, 1.68f, 2.34f, 1.825f, 0.840f, 0}, // 0: hatchback
    {4.48f, 1.76f, 2.76f, 2.240f, 0.880f, 0}, // 1: mpv
    {4.66f, 1.80f, 2.80f, 2.330f, 0.900f, 0}, // 2: sedan
    {6.35f, 2.12f, 3.62f, 3.175f, 1.060f, 0}, // 3: shuttle
    {1.85f, 0.70f, 1.26f, 0.925f, 0.350f, 1}, // 4: compact_scooter
    {1.98f, 0.76f, 1.35f, 0.990f, 0.380f, 1}, // 5: maxi_scooter
};

/**
 * Pure C++20 Unified Traffic AI Kernel (Arscity v7.3 — ABI 550).
 * Simulates ALL 6 Nusantara vehicle archetypes (4 cars/bus + 2 scooters) inside ONE deterministic
 * O(1) SpatialHash solver with:
 * - Physical footprint collision (halfLength/halfWidth), curb sub-lane passing tolerance ONLY on
 *   wide roads (width >= 10m) away from multi-way intersections (> 12m)
 * - Inline single-file scooter queuing on narrow roads (width < 10m)
 * - Exponential speed-gated cornering lean (+/-0.24 rad) for scooters
 * - Wetness slowdown (0.78x scooters, 0.90x cars), optional flood depth slowdown, pedestrian
 *   crosswalk yields, per-node Intersection Slot Locks, and player vehicle obstacle priority braking.
 */
class TrafficKernel {
public:
    static constexpr float SPAWN_CLEARANCE_M = 12.0f;
    static constexpr float CONE_DETECT_M = 9.0f;
    static constexpr float STOP_DISTANCE_M = 6.5f;
    static constexpr float HARD_SEPARATION_M = 4.2f;
    static constexpr float COMMIT_BARRIER_M = 4.0f;
    static constexpr float INTERSECTION_LOCK_RADIUS_M = 6.0f;
    static constexpr float INTERSECTION_PASS_EXCLUSION_M = 12.0f;
    static constexpr float STOP_LINE_OFFSET_M = 7.5f;
    static constexpr float DEADLOCK_TIMEOUT_S = 7.0f;
    static constexpr float WIDE_ROAD_MIN_WIDTH_M = 10.0f;
    static constexpr float SCOOTER_LANE_BIAS_M = 1.65f;
    static constexpr float SCOOTER_MAX_LEAN_RAD = 0.24f;
    static constexpr float SCOOTER_WET_SPEED_MULT = 0.78f;
    static constexpr float CAR_WET_SPEED_MULT = 0.90f;
    static constexpr float DEFAULT_SIGNAL_GREEN_SEC = 6.0f;
    static constexpr float DEFAULT_SIGNAL_YELLOW_SEC = 2.5f;

    int32_t nodeCount = 0;
    int32_t edgeCount = 0;
    int32_t agentCount = 0;
    int32_t simTick = 0;
    float timeOfDay = 12.0f;
    float wetnessFactor = 0.0f;
    float signalClock = 0.0f;
    float signalGreenSec = DEFAULT_SIGNAL_GREEN_SEC;
    float signalYellowSec = DEFAULT_SIGNAL_YELLOW_SEC;
    int32_t signalsEnabled = 1;
    int32_t outYieldingSignalCount = 0;

    int32_t hasPlayerObstacle = 0;
    float playerObsX = 0.0f;
    float playerObsY = 0.0f;
    float playerObsZ = 0.0f;
    float playerObsFwdX = 0.0f;
    float playerObsFwdZ = 1.0f;
    float playerObsSpeed = 0.0f;
    float playerObsHalfLen = 2.25f;
    float playerObsHalfWid = 0.90f;

    int32_t pedYieldCount = 0;
    float pedYieldX[MAX_PED_YIELDS];
    float pedYieldZ[MAX_PED_YIELDS];

    uint8_t nodeSignalPhase[MAX_ROAD_NODES]; // 0=EW_GREEN, 1=EW_YELLOW(2.5s), 2=NS_GREEN, 3=NS_YELLOW(2.5s)
    uint8_t nodeSignalOverrideActive[MAX_ROAD_NODES];
    uint8_t nodeSignalOverridePhase[MAX_ROAD_NODES];

    TrafficRoadNode nodes[MAX_ROAD_NODES];
    TrafficRoadEdge edges[MAX_ROAD_EDGES];

    // SoA Vehicle Agent State (Unified cars + scooters)
    int32_t agentId[MAX_TRAFFIC_VEHICLES];
    int32_t agentKind[MAX_TRAFFIC_VEHICLES];
    uint8_t agentArchetypeId[MAX_TRAFFIC_VEHICLES];
    uint8_t agentIsScooter[MAX_TRAFFIC_VEHICLES];
    float agentHalfLength[MAX_TRAFFIC_VEHICLES];
    float agentHalfWidth[MAX_TRAFFIC_VEHICLES];
    float agentLaneBiasLeft[MAX_TRAFFIC_VEHICLES];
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
    float agentPrevYaw[MAX_TRAFFIC_VEHICLES];
    float agentPitch[MAX_TRAFFIC_VEHICLES];
    float agentLeanAngle[MAX_TRAFFIC_VEHICLES];
    float agentWetSpeedMult[MAX_TRAFFIC_VEHICLES];
    math::Quat agentQuat[MAX_TRAFFIC_VEHICLES];
    uint8_t agentBraking[MAX_TRAFFIC_VEHICLES];
    uint8_t agentFlags[MAX_TRAFFIC_VEHICLES];
    float agentStuckTimer[MAX_TRAFFIC_VEHICLES];
    int32_t agentLockedNodeIdx[MAX_TRAFFIC_VEHICLES];
    uint8_t agentTurning[MAX_TRAFFIC_VEHICLES];
    math::Vec3 agentTurnCenter[MAX_TRAFFIC_VEHICLES];
    float agentTurnStartAng[MAX_TRAFFIC_VEHICLES];
    float agentTurnProgress[MAX_TRAFFIC_VEHICLES];
    float agentTurnRadius[MAX_TRAFFIC_VEHICLES];
    int32_t agentColorIndex[MAX_TRAFFIC_VEHICLES];

    // Contiguous zero-copy GPU InstancedMesh Matrix4 output buffers (all 6 archetypes)
    int32_t archetypeCounts[VEHICLE_ARCHETYPE_COUNT];
    float bodyMatrices[VEHICLE_ARCHETYPE_COUNT][MAX_TRAFFIC_VEHICLES * 16];
    int32_t bodyColorIndices[VEHICLE_ARCHETYPE_COUNT][MAX_TRAFFIC_VEHICLES];
    float shadowMatrices[MAX_TRAFFIC_VEHICLES * 16];
    float beamMatrices[MAX_TRAFFIC_VEHICLES * 16];
    // Packed stride-9 transform buffer: [x, y, z, yaw, pitch, rollLean, speed, flags, archetypeId]
    float agentTransforms[MAX_TRAFFIC_VEHICLES * TRAFFIC_TRANSFORM_STRIDE];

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
    void setNodeElevation(int32_t nodeIdx, float elevationOffset, int32_t isRoundabout) noexcept;
    void setEdgeElevation(int32_t edgeIdx, float startElevationOffset, float endElevationOffset) noexcept;

    int32_t rebuildAgents(int32_t targetCount, const terrain::TerrainKernel* terrain) noexcept;
    bool removeAgent(int32_t idx) noexcept;
    void setPlayerObstacle(int32_t active, float x, float y, float z) noexcept;
    void setPlayerObstacleEx(
        int32_t active,
        float x, float y, float z,
        float fwdX, float fwdZ,
        float speed,
        float halfLen, float halfWid
    ) noexcept;
    void clearPedestrianYields() noexcept;
    void addPedestrianYield(float x, float z) noexcept;
    void setWetness(float wetness) noexcept { wetnessFactor = math::clampf(wetness, 0.0f, 1.0f); }
    void setTimeOfDay(float hour) noexcept { timeOfDay = hour; }
    void setSignalsEnabled(int32_t enabled) noexcept { signalsEnabled = enabled ? 1 : 0; }
    void setSignalClock(float clockSec) noexcept { signalClock = clockSec >= 0.0f ? clockSec : 0.0f; }
    void setSignalTiming(float greenSec, float yellowSec) noexcept {
        signalGreenSec = math::clampf(greenSec, 3.0f, 60.0f);
        signalYellowSec = math::clampf(yellowSec, 1.0f, 6.0f);
    }
    void setNodeSignalOverride(int32_t nodeIdx, int32_t phase) noexcept {
        if (nodeIdx < 0 || nodeIdx >= MAX_ROAD_NODES) return;
        if (phase < 0 || phase > 3) {
            nodeSignalOverrideActive[nodeIdx] = 0;
            return;
        }
        nodeSignalOverrideActive[nodeIdx] = 1;
        nodeSignalOverridePhase[nodeIdx] = static_cast<uint8_t>(phase);
        nodeSignalPhase[nodeIdx] = static_cast<uint8_t>(phase);
    }
    void clearSignalOverrides() noexcept {
        for (int32_t n = 0; n < MAX_ROAD_NODES; ++n) {
            nodeSignalOverrideActive[n] = 0;
            nodeSignalOverridePhase[n] = 0;
        }
    }
    bool isSignalizedIntersectionNode(int32_t nodeIdx) const noexcept;
    uint8_t evaluateNodeSignalPhase(int32_t nodeIdx) const noexcept;
    void step(
        float deltaTime,
        const terrain::TerrainKernel* terrain,
        bool buildHeadlightBeams,
        const FloodSimulationKernel* flood = nullptr
    ) noexcept;
    void writeOutputMatrices(bool buildHeadlightBeams) noexcept;

private:
    float sampleSurfaceY(float x, float z, float fallbackY, const terrain::TerrainKernel* terrain) const noexcept;
    float sampleEdgeElevationY(const TrafficRoadEdge& edge, float tRaw, const terrain::TerrainKernel* terrain) const noexcept;
    float computeLaneOffset(const TrafficRoadEdge& edge, bool isScooter, float* outBiasLeft = nullptr) const noexcept;
    float distToNearestJunction(float x, float y, float z) const noexcept;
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
        const terrain::TerrainKernel* terrain,
        float dt,
        float explicitFrontY = -1e9f,
        float explicitRearY = -1e9f
    ) noexcept;
    void placeAgentOnEdge(int32_t idx, const terrain::TerrainKernel* terrain, float dt = 0.0f) noexcept;
    void rebuildSpatialIndex() noexcept;
    bool isPositionClear(const math::Vec3& pos, float minClearM, int32_t excludeIdx, float nodeClearM) const noexcept;
    bool canSidePass(int32_t idxA, int32_t idxB, float dx, float dz, float fwdX, float fwdZ, bool nearJunction) const noexcept;
    bool wouldMoveClipAny(int32_t idx, const math::Vec3& candPos) const noexcept;
    void releaseNodeLock(int32_t idx) noexcept;
    bool relocateDeadlocked(int32_t idx, const terrain::TerrainKernel* terrain) noexcept;
};

} // namespace arscity::simulation
