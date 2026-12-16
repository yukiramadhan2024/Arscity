#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::animation {

constexpr int32_t MAX_SPRING_CHANNELS = 1024;
constexpr int32_t MAX_FP_OBBS = 512;

/**
 * Pure freestanding C++20 Spring Animation, Orbit Camera Smoothing & First-Person Collision/Driving Kernel.
 * Steps up to 1024 damped harmonic construction springs via symplectic sub-stepped Euler,
 * smooths orbit/drone camera polar coordinates inside map bounds,
 * and resolves 1:1 First-Person wall-sliding OBB collisions + X-Ray bypass + Driving Mode vehicle dynamics.
 */
class SpringKinematicsKernel {
public:
    // Batched construction / HUD spring channels
    float spPos[MAX_SPRING_CHANNELS];
    float spVel[MAX_SPRING_CHANNELS];
    float spTarget[MAX_SPRING_CHANNELS];
    float spStiffness[MAX_SPRING_CHANNELS];
    float spDamping[MAX_SPRING_CHANNELS];
    uint8_t spActive[MAX_SPRING_CHANNELS];

    // Building / obstacle OBB colliders for First-Person sliding collision
    float obbCx[MAX_FP_OBBS];
    float obbCz[MAX_FP_OBBS];
    float obbHalfW[MAX_FP_OBBS];
    float obbHalfD[MAX_FP_OBBS];
    float obbYaw[MAX_FP_OBBS];
    float obbMinY[MAX_FP_OBBS];
    float obbMaxY[MAX_FP_OBBS];
    uint8_t obbHasDoorway[MAX_FP_OBBS];
    int32_t obbCount = 0;

    // Orbit camera state outputs
    float camTargetX = 0.0f, camTargetY = 0.0f, camTargetZ = 0.0f;
    float camRadius = 90.0f, camTheta = 0.78f, camPhi = 0.85f;

    // First-Person / Driving step outputs
    float fpOutX = 0.0f, fpOutY = 1.68f, fpOutZ = 0.0f;
    float fpOutVelY = 0.0f;
    float fpOutHeading = 0.0f;
    float fpOutSpeed = 0.0f;
    float fpOutPitch = 0.0f;
    float fpOutRoll = 0.0f;
    int32_t fpOutGrounded = 1;
    int32_t fpOutCollided = 0;

    constexpr SpringKinematicsKernel() noexcept = default;

    void resetSprings() noexcept;
    void resetObbColliders() noexcept { obbCount = 0; }

    int32_t addObbCollider(
        float cx, float cz, float halfW, float halfD, float yaw,
        float minY, float maxY, uint8_t hasDoorway
    ) noexcept;

    /**
     * Sub-steps `count` spring channels stably using semi-implicit symplectic Euler.
     * Returns active channel count after step.
     */
    int32_t stepSpringBatch(int32_t count, float dtSec) noexcept;

    /**
     * Smooths orbit/drone camera state toward targets and clamps inside `[-mapSize/2, +mapSize/2]`.
     */
    void stepOrbitCameraSpring(
        float goalTx, float goalTy, float goalTz,
        float goalRadius, float goalTheta, float goalPhi,
        float mapSize, float dampingFactor, float dtSec
    ) noexcept;

    /**
     * Evaluates one frame of 1:1 First-Person human walk (sliding OBB resolution + X-Ray bypass)
     * OR Driving Mode vehicle kinematics with terrain-clamped suspension pitch & roll.
     */
    int32_t solveFirstPersonStep(
        float curX, float curY, float curZ,
        float curVelY, float curHeading, float curSpeed,
        float wishFwd, float wishRight, float wishSteer,
        float dtSec, float eyeHeight, float playerRadius, float mapSize,
        int32_t xRayGhost, int32_t jumpPressed, int32_t drivingMode,
        const arscity::terrain::TerrainKernel* terrain
    ) noexcept;
};

} // namespace arscity::animation
