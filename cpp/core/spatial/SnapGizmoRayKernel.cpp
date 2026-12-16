#include "core/spatial/SnapGizmoRayKernel.hpp"

namespace arscity::spatial {

using namespace arscity::math;

void SnapGizmoRayKernel::reset() noexcept {
    edgeCount = 0;
    obbCount = 0;
    outHitX = outHitY = outHitZ = 0.0f;
    outHitDist = 0.0f;
    outSnappedX = outSnappedZ = outSnappedYaw = 0.0f;
    outDidSnap = 0;
    outNearestEdgeIdx = -1;
    outGizmoDelta = 0.0f;
    outGizmoAngle = 0.0f;
    outSatCollided = 0;
    outSatOverlapIdx = -1;
}

int32_t SnapGizmoRayKernel::addSnapEdge(float ax, float az, float bx, float bz, float halfW) noexcept {
    if (edgeCount >= MAX_SNAP_EDGES) return edgeCount;
    const int32_t idx = edgeCount++;
    edgeAx[idx] = ax; edgeAz[idx] = az;
    edgeBx[idx] = bx; edgeBz[idx] = bz;
    edgeHalfW[idx] = maxf(0.0f, halfW);
    return edgeCount;
}

int32_t SnapGizmoRayKernel::addPlacedObb(float cx, float cz, float halfW, float halfD, float yaw) noexcept {
    if (obbCount >= MAX_SNAP_OBBS) return obbCount;
    const int32_t idx = obbCount++;
    obbCx[idx] = cx; obbCz[idx] = cz;
    obbHalfW[idx] = maxf(0.1f, halfW);
    obbHalfD[idx] = maxf(0.1f, halfD);
    obbYaw[idx] = yaw;
    return obbCount;
}

int32_t SnapGizmoRayKernel::intersectRayPlaneY(
    float origX, float origY, float origZ,
    float dirX, float dirY, float dirZ,
    float planeY
) noexcept {
    if (absf(dirY) < 1e-6f) return 0;
    const float t = (planeY - origY) / dirY;
    if (t < 0.0f || t > 10000.0f) return 0;
    outHitX = origX + dirX * t;
    outHitY = planeY;
    outHitZ = origZ + dirZ * t;
    outHitDist = t;
    return 1;
}

int32_t SnapGizmoRayKernel::intersectRayObb3D(
    float origX, float origY, float origZ,
    float dirX, float dirY, float dirZ,
    float boxCx, float boxCy, float boxCz,
    float halfW, float halfH, float halfD, float yaw
) noexcept {
    const float ca = cosf_det(-yaw), sa = sinf_det(-yaw);
    const float dx = origX - boxCx, dy = origY - boxCy, dz = origZ - boxCz;
    const float oLoc[3] = {dx * ca - dz * sa, dy, dx * sa + dz * ca};
    const float dLoc[3] = {dirX * ca - dirZ * sa, dirY, dirX * sa + dirZ * ca};
    const float ext[3] = {maxf(0.05f, halfW), maxf(0.05f, halfH), maxf(0.05f, halfD)};

    float tMin = 0.0f;
    float tMax = 10000.0f;
    for (int a = 0; a < 3; ++a) {
        if (absf(dLoc[a]) < 1e-6f) {
            if (oLoc[a] < -ext[a] || oLoc[a] > ext[a]) return 0;
        } else {
            float t1 = (-ext[a] - oLoc[a]) / dLoc[a];
            float t2 = ( ext[a] - oLoc[a]) / dLoc[a];
            if (t1 > t2) { const float tmp = t1; t1 = t2; t2 = tmp; }
            if (t1 > tMin) tMin = t1;
            if (t2 < tMax) tMax = t2;
            if (tMin > tMax) return 0;
        }
    }

    outHitDist = tMin;
    outHitX = origX + dirX * tMin;
    outHitY = origY + dirY * tMin;
    outHitZ = origZ + dirZ * tMin;
    return 1;
}

int32_t SnapGizmoRayKernel::testObbOverlap2D(
    float cx0, float cz0, float hw0, float hd0, float yaw0,
    float cx1, float cz1, float hw1, float hd1, float yaw1,
    float marginM
) noexcept {
    const float tx = cx1 - cx0;
    const float tz = cz1 - cz0;

    const float u0x = cosf_det(yaw0), u0z = sinf_det(yaw0);
    const float v0x = -u0z,           v0z = u0x;
    const float u1x = cosf_det(yaw1), u1z = sinf_det(yaw1);
    const float v1x = -u1z,           v1z = u1x;

    const float ehw0 = hw0 + marginM * 0.5f;
    const float ehd0 = hd0 + marginM * 0.5f;
    const float ehw1 = hw1 + marginM * 0.5f;
    const float ehd1 = hd1 + marginM * 0.5f;

    const float axesX[4] = {u0x, v0x, u1x, v1x};
    const float axesZ[4] = {u0z, v0z, u1z, v1z};

    for (int a = 0; a < 4; ++a) {
        const float ax = axesX[a], az = axesZ[a];
        const float dist = absf(tx * ax + tz * az);
        const float r0 = ehw0 * absf(u0x * ax + u0z * az) + ehd0 * absf(v0x * ax + v0z * az);
        const float r1 = ehw1 * absf(u1x * ax + u1z * az) + ehd1 * absf(v1x * ax + v1z * az);
        if (dist >= (r0 + r1)) return 0; // Separating axis found!
    }
    return 1;
}

int32_t SnapGizmoRayKernel::solveMagneticSnapAndSat(
    float candX, float candZ, float candYaw,
    float candHalfW, float candHalfD,
    float setbackM, float snapThresholdM, float gridStepM
) noexcept {
    float bestDist = snapThresholdM;
    int32_t bestEdge = -1;
    float bestTargetX = candX, bestTargetZ = candZ, bestYaw = candYaw;

    for (int32_t i = 0; i < edgeCount; ++i) {
        const float dx = edgeBx[i] - edgeAx[i];
        const float dz = edgeBz[i] - edgeAz[i];
        const float len2 = dx * dx + dz * dz;
        if (len2 < 1e-4f) continue;

        const float proj = clampf(((candX - edgeAx[i]) * dx + (candZ - edgeAz[i]) * dz) / len2, 0.0f, 1.0f);
        const float px = edgeAx[i] + dx * proj;
        const float pz = edgeAz[i] + dz * proj;
        const float segLen = sqrtf_fast(len2);
        const float nx = -dz / segLen;
        const float nz =  dx / segLen;

        const float sideDot = (candX - px) * nx + (candZ - pz) * nz;
        const float sign = (sideDot >= 0.0f) ? 1.0f : -1.0f;
        const float desiredOffset = edgeHalfW[i] + candHalfD + setbackM;
        const float radialErr = absf(absf(sideDot) - desiredOffset);

        if (radialErr < bestDist) {
            bestDist = radialErr;
            bestEdge = i;
            bestTargetX = px + nx * sign * desiredOffset;
            bestTargetZ = pz + nz * sign * desiredOffset;
            bestYaw = (sign > 0.0f) ? atan2f_det(nx, nz) : atan2f_det(-nx, -nz);
        }
    }

    if (bestEdge >= 0) {
        outSnappedX = bestTargetX;
        outSnappedZ = bestTargetZ;
        outSnappedYaw = bestYaw;
        outDidSnap = 1;
        outNearestEdgeIdx = bestEdge;
    } else if (gridStepM > 0.05f) {
        outSnappedX = floorf_fast(candX / gridStepM + 0.5f) * gridStepM;
        outSnappedZ = floorf_fast(candZ / gridStepM + 0.5f) * gridStepM;
        outSnappedYaw = candYaw;
        outDidSnap = 1;
        outNearestEdgeIdx = -1;
    } else {
        outSnappedX = candX;
        outSnappedZ = candZ;
        outSnappedYaw = candYaw;
        outDidSnap = 0;
        outNearestEdgeIdx = -1;
    }

    // Verify 2D SAT non-overlap against all placed OBBs
    outSatCollided = 0;
    outSatOverlapIdx = -1;
    for (int32_t i = 0; i < obbCount; ++i) {
        if (testObbOverlap2D(
                outSnappedX, outSnappedZ, candHalfW, candHalfD, outSnappedYaw,
                obbCx[i], obbCz[i], obbHalfW[i], obbHalfD[i], obbYaw[i], 0.20f)) {
            outSatCollided = 1;
            outSatOverlapIdx = i;
            break;
        }
    }
    return outSatCollided;
}

} // namespace arscity::spatial
