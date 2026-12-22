#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::simulation {

class TrafficKernel;

constexpr int32_t MAX_PEDESTRIANS = 1024;
constexpr int32_t MAX_WALKABLE_EDGES = 512;
constexpr int32_t MAX_EXCLUSION_SEGMENTS = 4096;
constexpr int32_t MAX_EXCLUSION_NODES = 512;
constexpr int32_t MAX_BUILDING_OBBS = 1024;
constexpr int32_t MAX_PLAZAS = 256;

struct WalkableEdge {
    int32_t isPedestrianOnly = 0;
    float width = 9.0f;
    float sidewalkWidth = 1.5f;
    float curbHeight = 0.16f;
    float length = 40.0f;
    math::Vec3 cp[4];
};

struct ExclusionSegment2D {
    float ax, az, bx, bz, halfWidth;
};

struct ExclusionNode2D {
    float x, z, maxHalfWidth;
};

struct BuildingOBB {
    float x, z;
    float cosNegRot, sinNegRot;
    float halfW, halfL;
};

struct PlazaZone {
    math::Vec3 origin;
    math::Vec3 axisX;
    math::Vec3 axisZ;
    float spanX;
    float spanZ;
    float rotationY;
};

/**
 * Pure C++20 Articulated 7-Part Pedestrian Kernel (Zero-Allocation SoA Arena).
 * Enforces strict sidewalk anti-asphalt exclusion (`margin >= 0.8m`, `nodeClear > maxHalfW + 2.5m`),
 * building OBB wall avoidance, and computes all 7 articulated body-part Matrix4 buffers
 * (torsoHead, left/right thighs, left/right calves with real knee flexion, left/right arms + umbrellas)
 * for up to 1,024 NPCs directly into zero-copy WASM Float32Array memory!
 */
class PedestrianKernel {
public:
    static constexpr float MIN_ROAD_EDGE_MARGIN_M = 0.8f;
    static constexpr float SIDEWALK_MIN_OFFSET_M = 1.15f;
    static constexpr float SIDEWALK_MAX_OFFSET_M = 2.10f;
    static constexpr float INTERSECTION_CLEARANCE_M = 2.5f;
    static constexpr float HIP_HEIGHT_M = 0.86f;
    static constexpr float THIGH_LENGTH_M = 0.42f;

    int32_t walkableEdgeCount = 0;
    int32_t exclSegCount = 0;
    int32_t exclNodeCount = 0;
    int32_t buildingCount = 0;
    int32_t plazaCount = 0;
    int32_t agentCount = 0;
    int32_t umbrellaCount = 0;
    float simTime = 0.0f;
    float timeOfDay = 12.0f;
    float signalClock = 0.0f;

    WalkableEdge walkableEdges[MAX_WALKABLE_EDGES];
    ExclusionSegment2D exclSegs[MAX_EXCLUSION_SEGMENTS];
    ExclusionNode2D exclNodes[MAX_EXCLUSION_NODES];
    BuildingOBB buildings[MAX_BUILDING_OBBS];
    PlazaZone plazas[MAX_PLAZAS];

    // SoA Pedestrian Agent State
    int32_t agentId[MAX_PEDESTRIANS];
    uint8_t agentZoneKind[MAX_PEDESTRIANS]; // 0=sidewalk, 1=plaza
    int32_t agentEdgeIdx[MAX_PEDESTRIANS];
    int32_t agentPlazaIdx[MAX_PEDESTRIANS];
    int32_t agentSide[MAX_PEDESTRIANS];
    float agentT[MAX_PEDESTRIANS];
    int32_t agentDir[MAX_PEDESTRIANS];
    float agentBaseSpeed[MAX_PEDESTRIANS];
    float agentCurSpeed[MAX_PEDESTRIANS];
    float agentHeightScale[MAX_PEDESTRIANS];
    float agentLateralOffset[MAX_PEDESTRIANS];
    float agentPosX[MAX_PEDESTRIANS];
    float agentPosY[MAX_PEDESTRIANS];
    float agentPosZ[MAX_PEDESTRIANS];
    float agentYaw[MAX_PEDESTRIANS];
    float agentWalkPhase[MAX_PEDESTRIANS];
    float agentPauseTimer[MAX_PEDESTRIANS];
    float agentNextPauseTimer[MAX_PEDESTRIANS];
    uint8_t agentHasUmbrella[MAX_PEDESTRIANS];
    uint8_t agentGathering[MAX_PEDESTRIANS];
    uint8_t agentWaitingSignal[MAX_PEDESTRIANS];
    int32_t agentShirtColorIdx[MAX_PEDESTRIANS];
    int32_t agentPantsColorIdx[MAX_PEDESTRIANS];
    int32_t agentUmbrellaColorIdx[MAX_PEDESTRIANS];

    // Zero-copy 7-Part Articulated Matrix4 Output Buffers + Umbrella Buffer
    float torsoHeadMatrices[MAX_PEDESTRIANS * 16];
    float leftThighMatrices[MAX_PEDESTRIANS * 16];
    float leftCalfMatrices[MAX_PEDESTRIANS * 16];
    float rightThighMatrices[MAX_PEDESTRIANS * 16];
    float rightCalfMatrices[MAX_PEDESTRIANS * 16];
    float leftArmMatrices[MAX_PEDESTRIANS * 16];
    float rightArmMatrices[MAX_PEDESTRIANS * 16];
    float umbrellaMatrices[MAX_PEDESTRIANS * 16];
    int32_t umbrellaColorIndices[MAX_PEDESTRIANS];

    constexpr PedestrianKernel() noexcept = default;

    void resetWorldData() noexcept;
    int32_t addWalkableEdge(
        int32_t isPedestrianOnly,
        float width,
        float sidewalkWidth,
        float curbHeight,
        float length,
        const math::Vec3& p0,
        const math::Vec3& p1,
        const math::Vec3& p2,
        const math::Vec3& p3
    ) noexcept;
    void addExclusionSegment(float ax, float az, float bx, float bz, float halfWidth) noexcept;
    void addExclusionNode(float x, float z, float maxHalfWidth) noexcept;
    void addBuildingOBB(float x, float z, float rotationY, float width, float length) noexcept;
    void addPlazaZone(
        float ox, float oy, float oz,
        float axX, float axZ,
        float azX, float azZ,
        float spanX, float spanZ,
        float rotationY
    ) noexcept;

    bool isPointOnRoadOrIntersection(float x, float z) const noexcept;
    float getMinMarginOutsideAsphalt(float x, float z) const noexcept;
    bool isPointInsideBuildingWall(float x, float z, float margin) const noexcept;

    int32_t rebuildAgents(int32_t targetCount, const terrain::TerrainKernel* terrain, bool umbrellasActive) noexcept;
    void setTimeOfDay(float hour) noexcept { timeOfDay = hour; }
    void setSignalClock(float clockSec) noexcept { signalClock = clockSec; }
    void step(
        float deltaTime,
        const terrain::TerrainKernel* terrain,
        bool umbrellasActive,
        const TrafficKernel* traffic = nullptr
    ) noexcept;
    void writeArticulatedMatrices(bool umbrellasActive) noexcept;

private:
    float sampleSidewalkY(float x, float z, float fallbackY, float curbOffset, const terrain::TerrainKernel* terrain) const noexcept;
    float computeSidewalkLateralOffset(const WalkableEdge& edge, float seedVal) const noexcept;
    void placeOnSidewalk(int32_t idx, const terrain::TerrainKernel* terrain) noexcept;
};

} // namespace arscity::simulation
