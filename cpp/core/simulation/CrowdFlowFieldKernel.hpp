#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::simulation {

constexpr int32_t CROWD_GRID_RES = 48;
constexpr int32_t MAX_CROWD_OBBS = 256;
constexpr int32_t MAX_CROWD_GOALS = 32;
constexpr int32_t MAX_CROWD_AGENTS = 256;

/**
 * Pure freestanding C++20 2D Crowd Potential Flow-Field & Helbing Social-Force Steering Kernel.
 * Solves smooth distance-potential attraction toward plaza/transit destinations around solid building OBBs
 * over a 48x48 spatial grid, and computes collision-free sidewalk steering vectors for up to 256 NPCs.
 */
class CrowdFlowFieldKernel {
public:
    // Obstacle & Plaza Goal lists
    float obbCx[MAX_CROWD_OBBS], obbCz[MAX_CROWD_OBBS], obbHw[MAX_CROWD_OBBS], obbHd[MAX_CROWD_OBBS];
    int32_t obbCount = 0;

    float goalX[MAX_CROWD_GOALS], goalZ[MAX_CROWD_GOALS], goalWeight[MAX_CROWD_GOALS];
    int32_t goalCount = 0;

    // 48x48 potential grid & gradients
    float fieldPotential[CROWD_GRID_RES * CROWD_GRID_RES];
    float fieldDirX[CROWD_GRID_RES * CROWD_GRID_RES];
    float fieldDirZ[CROWD_GRID_RES * CROWD_GRID_RES];
    uint8_t fieldBlocked[CROWD_GRID_RES * CROWD_GRID_RES];

    // Steered NPC query states
    float agentX[MAX_CROWD_AGENTS], agentZ[MAX_CROWD_AGENTS];
    float agentVx[MAX_CROWD_AGENTS], agentVz[MAX_CROWD_AGENTS];
    float outSteerX[MAX_CROWD_AGENTS], outSteerZ[MAX_CROWD_AGENTS];
    int32_t agentCount = 0;

    float domainHalfSize = 180.0f;
    float outMeanFlowSpeed = 0.0f;

    constexpr CrowdFlowFieldKernel() noexcept = default;

    void reset() noexcept;
    int32_t addBuildingObstacle(float cx, float cz, float hw, float hd) noexcept;
    int32_t addPlazaAttractor(float x, float z, float weight) noexcept;
    int32_t addAgentState(float x, float z, float vx, float vz) noexcept;

    /**
     * Solves obstacle-aware harmonic potential gradient grid + Helbing pair repulsion steering.
     * Returns steered agent count.
     */
    int32_t solveCrowdFlow(float worldHalfSize, float relaxIters, float preferredSpeedMs) noexcept;
};

} // namespace arscity::simulation
