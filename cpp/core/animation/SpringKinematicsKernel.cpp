#include "core/animation/SpringKinematicsKernel.hpp"

namespace arscity::animation {

using namespace arscity::math;

void SpringKinematicsKernel::resetSprings() noexcept {
    for (int32_t i = 0; i < MAX_SPRING_CHANNELS; ++i) {
        spPos[i] = 0.0f;
        spVel[i] = 0.0f;
        spTarget[i] = 0.0f;
        spStiffness[i] = 180.0f;
        spDamping[i] = 22.0f;
        spActive[i] = 0;
    }
}

int32_t SpringKinematicsKernel::addObbCollider(
    float cx, float cz, float halfW, float halfD, float yaw,
    float minY, float maxY, uint8_t hasDoorway
) noexcept {
    if (obbCount >= MAX_FP_OBBS) return obbCount;
    const int32_t idx = obbCount++;
    obbCx[idx] = cx;
    obbCz[idx] = cz;
    obbHalfW[idx] = maxf(0.1f, halfW);
    obbHalfD[idx] = maxf(0.1f, halfD);
    obbYaw[idx] = yaw;
    obbMinY[idx] = minY;
    obbMaxY[idx] = maxY;
    obbHasDoorway[idx] = hasDoorway;
    return obbCount;
}

int32_t SpringKinematicsKernel::stepSpringBatch(int32_t count, float dtSec) noexcept {
    const int32_t n = maxi(0, mini(MAX_SPRING_CHANNELS, count));
    const float clampedDt = clampf(dtSec, 0.0001f, 0.1f);
    const int32_t subSteps = (clampedDt > 0.025f) ? 3 : 2;
    const float h = clampedDt / static_cast<float>(subSteps);

    int32_t activeCount = 0;
    for (int32_t i = 0; i < n; ++i) {
        if (!spActive[i]) continue;
        const float k = clampf(spStiffness[i], 10.0f, 1200.0f);
        const float c = clampf(spDamping[i], 2.0f, 120.0f);
        const float tgt = spTarget[i];
        float p = spPos[i];
        float v = spVel[i];

        for (int32_t s = 0; s < subSteps; ++s) {
            const float acc = (tgt - p) * k - v * c;
            v += acc * h;
            p += v * h;
        }

        if (absf(tgt - p) < 0.0004f && absf(v) < 0.001f) {
            p = tgt;
            v = 0.0f;
            spActive[i] = 0;
        } else {
            ++activeCount;
        }
        spPos[i] = p;
        spVel[i] = v;
    }
    return activeCount;
}

void SpringKinematicsKernel::stepOrbitCameraSpring(
    float goalTx, float goalTy, float goalTz,
    float goalRadius, float goalTheta, float goalPhi,
    float mapSize, float dampingFactor, float dtSec
) noexcept {
    const float halfMap = maxf(100.0f, mapSize * 0.5f);
    const float clampTx = clampf(goalTx, -halfMap, halfMap);
    const float clampTz = clampf(goalTz, -halfMap, halfMap);
    const float clampRad = clampf(goalRadius, 6.0f, mapSize * 1.45f);
    const float clampPhi = clampf(goalPhi, 0.08f, HALF_PI - 0.04f);

    const float rate = clampf(dampingFactor, 1.0f, 30.0f);
    const float dt = clampf(dtSec, 0.0f, 0.1f);
    const float alpha = 1.0f - 1.0f / (1.0f + rate * dt + 0.5f * rate * rate * dt * dt);

    camTargetX = lerpf(camTargetX, clampTx, alpha);
    camTargetY = lerpf(camTargetY, goalTy, alpha);
    camTargetZ = lerpf(camTargetZ, clampTz, alpha);
    camRadius  = lerpf(camRadius, clampRad, alpha);
    camPhi     = lerpf(camPhi, clampPhi, alpha);

    // Shortest-angle theta interpolation
    float dTheta = goalTheta - camTheta;
    while (dTheta >  PI) dTheta -= TWO_PI;
    while (dTheta < -PI) dTheta += TWO_PI;
    camTheta += dTheta * alpha;
}

int32_t SpringKinematicsKernel::solveFirstPersonStep(
    float curX, float curY, float curZ,
    float curVelY, float curHeading, float curSpeed,
    float wishFwd, float wishRight, float wishSteer,
    float dtSec, float eyeHeight, float playerRadius, float mapSize,
    int32_t xRayGhost, int32_t jumpPressed, int32_t drivingMode,
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    const float dt = clampf(dtSec, 0.0001f, 0.08f);
    const float halfBound = maxf(25.0f, mapSize * 0.5f - 1.5f);
    const float eyeH = maxf(0.8f, eyeHeight);
    const float pRad = clampf(playerRadius, 0.25f, 1.8f);

    float nx = curX, nz = curZ;
    float ny = curY, vy = curVelY;
    float heading = curHeading;
    float speed = curSpeed;
    float pitch = 0.0f, roll = 0.0f;

    if (drivingMode != 0) {
        // Vehicle Ackerman-like driving kinematics on hilly streets
        const float maxDriveSpeed = 24.0f;
        const float targetSpd = wishFwd * maxDriveSpeed;
        const float accel = (absf(wishFwd) > 0.05f) ? 14.0f : 9.0f;
        speed = lerpf(speed, targetSpd, minf(1.0f, accel * dt));
        const float steerSign = (speed >= -0.05f) ? 1.0f : -1.0f;
        const float steerScale = clampf(absf(speed) / 6.0f, 0.0f, 1.0f);
        heading += wishSteer * steerSign * steerScale * 1.85f * dt;

        const float fwdX = sinf_det(heading), fwdZ = cosf_det(heading);
        nx += fwdX * speed * dt;
        nz += fwdZ * speed * dt;
        roll = clampf(-wishSteer * steerScale * (speed / maxDriveSpeed) * 0.09f, -0.09f, 0.09f);
    } else {
        // 1:1 Human Walk / Sprint
        const float walkSpeed = 6.2f;
        const float fx = sinf_det(heading), fz = cosf_det(heading);
        const float rx = cosf_det(heading), rz = -sinf_det(heading);
        float mvX = fx * wishFwd + rx * wishRight;
        float mvZ = fz * wishFwd + rz * wishRight;
        const float mvLen = hypot2f(mvX, mvZ);
        if (mvLen > 1e-4f) {
            const float normScale = minf(1.0f, mvLen) * walkSpeed / mvLen;
            mvX *= normScale;
            mvZ *= normScale;
        }
        nx += mvX * dt;
        nz += mvZ * dt;
        speed = hypot2f(mvX, mvZ);
    }

    // Clamp to expanded world boundaries
    nx = clampf(nx, -halfBound, halfBound);
    nz = clampf(nz, -halfBound, halfBound);

    // 2D Rotated OBB Wall-Sliding Collision Resolution (bypassed when X-Ray Ghost Walk active)
    int32_t collided = 0;
    if (xRayGhost == 0) {
        const float feetY = ny - eyeH;
        for (int32_t i = 0; i < obbCount; ++i) {
            if (feetY > obbMaxY[i] || (ny + 0.25f) < obbMinY[i]) continue;
            const float ca = cosf_det(-obbYaw[i]), sa = sinf_det(-obbYaw[i]);
            const float dx = nx - obbCx[i], dz = nz - obbCz[i];
            // Transform player center into OBB local coordinates
            const float lx = dx * ca - dz * sa;
            const float lz = dx * sa + dz * ca;

            const float ex = obbHalfW[i] + pRad;
            const float ez = obbHalfD[i] + pRad;
            if (absf(lx) < ex && absf(lz) < ez) {
                // Allow stepping inside doorway aperture centered along +Z front face
                if (obbHasDoorway[i] != 0 && absf(lx) < 0.85f && lz > obbHalfD[i] * 0.45f) {
                    continue;
                }
                const float penX = ex - absf(lx);
                const float penZ = ez - absf(lz);
                float nlx = lx, nlz = lz;
                if (penX < penZ) nlx = (lx >= 0.0f) ? ex : -ex;
                else             nlz = (lz >= 0.0f) ? ez : -ez;
                // Transform resolved point back to world XZ (wall slide!)
                const float cInv = cosf_det(obbYaw[i]), sInv = sinf_det(obbYaw[i]);
                nx = obbCx[i] + (nlx * cInv - nlz * sInv);
                nz = obbCz[i] + (nlx * sInv + nlz * cInv);
                collided = 1;
            }
        }
    }

    // Terrain elevation & gravity / jump
    const float groundY = (terrain && terrain->hasHeightfield) ? terrain->getHeightAt(nx, nz) : 0.0f;
    const float targetEyeY = groundY + eyeH;

    if (drivingMode != 0) {
        ny = targetEyeY;
        vy = 0.0f;
        fpOutGrounded = 1;
        if (terrain && terrain->hasHeightfield) {
            const float fwdX = sinf_det(heading), fwdZ = cosf_det(heading);
            const float hFront = terrain->getHeightAt(nx + fwdX * 1.4f, nz + fwdZ * 1.4f);
            const float hRear  = terrain->getHeightAt(nx - fwdX * 1.4f, nz - fwdZ * 1.4f);
            pitch = clampf(atan2f_det(hFront - hRear, 2.8f), -0.45f, 0.45f);
        }
    } else {
        if (jumpPressed != 0 && ny <= targetEyeY + 0.05f) {
            vy = 6.4f;
            fpOutGrounded = 0;
        }
        vy -= 18.0f * dt;
        ny += vy * dt;
        if (ny <= targetEyeY) {
            ny = targetEyeY;
            vy = 0.0f;
            fpOutGrounded = 1;
        } else {
            fpOutGrounded = 0;
        }
    }

    fpOutX = nx; fpOutY = ny; fpOutZ = nz;
    fpOutVelY = vy;
    fpOutHeading = heading;
    fpOutSpeed = speed;
    fpOutPitch = pitch;
    fpOutRoll = roll;
    fpOutCollided = collided;
    return collided;
}

} // namespace arscity::animation
