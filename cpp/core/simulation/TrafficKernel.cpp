#include "core/simulation/TrafficKernel.hpp"
#include "core/simulation/FloodSimulationKernel.hpp"

namespace arscity::simulation {

using namespace arscity::math;

namespace {

// Balanced 100-slot Nusantara fleet (slot 0 is hatchback so tests checking bodyMatrices[0] always have data):
// 24% mpv(1), 22% compact_scooter(4), 18% hatchback(0), 15% sedan(2), 14% maxi_scooter(5), 7% shuttle(3)
constexpr int32_t FLEET_SLOTS[100] = {
    0, 1, 4, 2, 5, 1, 4, 0, 1, 4,
    2, 5, 3, 1, 4, 0, 1, 2, 4, 5,
    1, 0, 4, 1, 2, 5, 4, 0, 1, 3,
    4, 2, 1, 0, 5, 4, 1, 2, 0, 4,
    1, 5, 4, 0, 2, 1, 3, 4, 5, 0,
    1, 2, 4, 1, 0, 4, 5, 2, 1, 4,
    0, 1, 3, 4, 2, 5, 1, 0, 4, 1,
    2, 5, 4, 0, 1, 4, 2, 5, 3, 1,
    0, 4, 1, 2, 5, 4, 0, 1, 2, 4,
    5, 1, 3, 0, 4, 1, 2, 5, 4, 3
};

inline void computeLeftHandNormal(float tx, float tz, float& lx, float& lz) noexcept {
    const float len = hypot2f(tx, tz);
    if (len < 1e-6f) {
        lx = 1.0f;
        lz = 0.0f;
        return;
    }
    const float inv = 1.0f / len;
    lx = tz * inv;
    lz = -tx * inv;
}

inline float wrapAngleRad(float a) noexcept {
    while (a > PI) a -= 2.0f * PI;
    while (a < -PI) a += 2.0f * PI;
    return a;
}

inline Quat quatFromAxisAngle(const Vec3& axis, float angleRad) noexcept {
    const float half = angleRad * 0.5f;
    const float s = sinf_det(half);
    return {axis.x * s, axis.y * s, axis.z * s, cosf_det(half)};
}

inline Quat quatMul(const Quat& a, const Quat& b) noexcept {
    return {
        a.w * b.x + a.x * b.w + a.y * b.z - a.z * b.y,
        a.w * b.y - a.x * b.z + a.y * b.w + a.z * b.x,
        a.w * b.z + a.x * b.y - a.y * b.x + a.z * b.w,
        a.w * b.w - a.x * b.x - a.y * b.y - a.z * b.z
    };
}

} // namespace

void TrafficKernel::resetRoadNetwork() noexcept {
    nodeCount = 0;
    edgeCount = 0;
    agentCount = 0;
    simTick = 0;
    signalClock = 0.0f;
    signalGreenSec = DEFAULT_SIGNAL_GREEN_SEC;
    signalYellowSec = DEFAULT_SIGNAL_YELLOW_SEC;
    outYieldingSignalCount = 0;
    wetnessFactor = 0.0f;
    pedYieldCount = 0;
    hasPlayerObstacle = 0;
    playerObsX = 0.0f;
    playerObsY = 0.0f;
    playerObsZ = 0.0f;
    playerObsFwdX = 0.0f;
    playerObsFwdZ = 1.0f;
    playerObsSpeed = 0.0f;
    playerObsHalfLen = 2.25f;
    playerObsHalfWid = 0.90f;
    for (int32_t n = 0; n < MAX_ROAD_NODES; ++n) {
        nodeSignalPhase[n] = APILL_EW_GREEN;
        nodeSignalOverrideActive[n] = 0;
        nodeSignalOverridePhase[n] = APILL_EW_GREEN;
    }
    for (int32_t k = 0; k < VEHICLE_ARCHETYPE_COUNT; ++k) {
        archetypeCounts[k] = 0;
    }
    spatialGrid.clear(12.0f);
}

int32_t TrafficKernel::addNode(int32_t id, float x, float y, float z) noexcept {
    if (nodeCount >= MAX_ROAD_NODES) return -1;
    const int32_t idx = nodeCount++;
    TrafficRoadNode& n = nodes[idx];
    n.id = id;
    n.pos = {x, y, z};
    n.degree = 0;
    n.lockOwnerAgentIdx = -1;
    n.elevationOffset = 0.0f;
    n.isRoundabout = 0;
    return idx;
}

int32_t TrafficKernel::addEdge(
    int32_t id,
    int32_t startNodeIdx,
    int32_t endNodeIdx,
    int32_t roadTypeCode,
    float width,
    float length,
    const Vec3& p0,
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3
) noexcept {
    if (edgeCount >= MAX_ROAD_EDGES) return -1;
    if (length < 12.0f) return -1;
    const int32_t idx = edgeCount++;
    TrafficRoadEdge& e = edges[idx];
    e.id = id;
    e.startNodeIdx = startNodeIdx;
    e.endNodeIdx = endNodeIdx;
    e.roadTypeCode = roadTypeCode;
    e.width = width > 2.0f ? width : 8.0f;
    e.length = length;
    e.cp[0] = p0;
    e.cp[1] = p1;
    e.cp[2] = p2;
    e.cp[3] = p3;
    e.startElevationOffset = 0.0f;
    e.endElevationOffset = 0.0f;

    if (startNodeIdx >= 0 && startNodeIdx < nodeCount && nodes[startNodeIdx].degree < MAX_NODE_DEGREE) {
        nodes[startNodeIdx].connectedEdgeIndices[nodes[startNodeIdx].degree++] = idx;
    }
    if (endNodeIdx >= 0 && endNodeIdx < nodeCount && nodes[endNodeIdx].degree < MAX_NODE_DEGREE) {
        nodes[endNodeIdx].connectedEdgeIndices[nodes[endNodeIdx].degree++] = idx;
    }
    return idx;
}

void TrafficKernel::setNodeElevation(int32_t nodeIdx, float elevationOffset, int32_t isRoundabout) noexcept {
    if (nodeIdx < 0 || nodeIdx >= nodeCount) return;
    nodes[nodeIdx].elevationOffset = elevationOffset > 0.0f ? elevationOffset : 0.0f;
    nodes[nodeIdx].isRoundabout = isRoundabout ? 1 : 0;
}

void TrafficKernel::setEdgeElevation(int32_t edgeIdx, float startElevationOffset, float endElevationOffset) noexcept {
    if (edgeIdx < 0 || edgeIdx >= edgeCount) return;
    edges[edgeIdx].startElevationOffset = startElevationOffset > 0.0f ? startElevationOffset : 0.0f;
    edges[edgeIdx].endElevationOffset = endElevationOffset > 0.0f ? endElevationOffset : 0.0f;
}

float TrafficKernel::sampleEdgeElevationY(const TrafficRoadEdge& edge, float tRaw, const terrain::TerrainKernel* terrain) const noexcept {
    const float t = clampf(tRaw, 0.0f, 1.0f);
    float startElev = edge.startElevationOffset;
    float endElev = edge.endElevationOffset;
    if (startElev <= 0.0f && edge.startNodeIdx >= 0 && edge.startNodeIdx < nodeCount) {
        startElev = nodes[edge.startNodeIdx].elevationOffset;
    }
    if (endElev <= 0.0f && edge.endNodeIdx >= 0 && edge.endNodeIdx < nodeCount) {
        endElev = nodes[edge.endNodeIdx].elevationOffset;
    }

    auto getGround = [&](float wx, float wz) noexcept -> float {
        if (!terrain || !terrain->hasHeightfield) return 0.0f;
        return terrain->getMaxDesignOrPhysHeightAt(wx, wz);
    };

    const Vec3 pt = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], t);
    const float localGround = getGround(pt.x, pt.z);

    if (startElev <= 0.1f && endElev <= 0.1f) {
        if (localGround < -0.20f) return 0.38f;
        return localGround + 0.10f;
    }

    const float g0 = maxf(-0.15f, getGround(edge.cp[0].x, edge.cp[0].z));
    const float g1 = maxf(-0.15f, getGround(edge.cp[3].x, edge.cp[3].z));
    const float smoothU = t * t * (3.0f - 2.0f * t);
    const float startDeckY = g0 + startElev + 0.10f;
    const float endDeckY = g1 + endElev + 0.10f;
    const float interpY = lerpf(startDeckY, endDeckY, smoothU);
    const float elevAt = startElev + (endElev - startElev) * smoothU;
    return maxf(interpY, localGround + maxf(0.10f, elevAt * 0.85f));
}

float TrafficKernel::sampleSurfaceY(float x, float z, float fallbackY, const terrain::TerrainKernel* terrain) const noexcept {
    if (!terrain || !terrain->hasHeightfield) {
        return maxf(0.06f, fallbackY + 0.06f);
    }
    const float rawY = terrain->getHeightAt(x, z);
    if (rawY < 0.25f) {
        return maxf(0.32f, fallbackY + 0.06f);
    }
    return rawY + 0.06f;
}

float TrafficKernel::computeLaneOffset(const TrafficRoadEdge& edge, bool isScooter, float* outBiasLeft) const noexcept {
    // Arterial boulevards (roadType == 0, width >= 20m) carry a central green median (half-width ~1.25m);
    // keep vehicular lanes well clear of the median strip while preserving the +1.65m scooter curb bias.
    const bool hasBoulevardMedian = (edge.roadTypeCode == 0 && edge.width >= 20.0f);
    const float base = hasBoulevardMedian
        ? minf(edge.width * 0.5f - 2.6f, maxf(3.65f, edge.width * 0.16f))
        : maxf(1.35f, minf(edge.width * 0.25f, 2.45f));
    if (isScooter && edge.width >= WIDE_ROAD_MIN_WIDTH_M) {
        const float curbMax = edge.width * 0.5f - 0.85f;
        const float offset = minf(curbMax, base + SCOOTER_LANE_BIAS_M);
        if (outBiasLeft) *outBiasLeft = maxf(0.0f, offset - base);
        return offset;
    }
    // Cars and scooters on narrow roads (< 10m) share the primary lane inline (0.0m bias)
    if (outBiasLeft) *outBiasLeft = 0.0f;
    return base;
}

float TrafficKernel::distToNearestJunction(float x, float y, float z) const noexcept {
    float minSq = 1e12f;
    for (int32_t n = 0; n < nodeCount; ++n) {
        if (nodes[n].degree >= 2) {
            const float nodeY = nodes[n].pos.y + nodes[n].elevationOffset;
            if (absf(y - nodeY) > 3.5f) continue;
            const float dx = x - nodes[n].pos.x;
            const float dz = z - nodes[n].pos.z;
            const float dSq = dx * dx + dz * dz;
            if (dSq < minSq) minSq = dSq;
        }
    }
    return minSq < 1e11f ? sqrtf_fast(minSq) : 999.0f;
}

void TrafficKernel::computeEdgeWorldPos(
    const TrafficRoadEdge& edge,
    float tRaw,
    int32_t dir,
    float laneOff,
    const terrain::TerrainKernel* terrain,
    Vec3& outPos,
    float& outDirX,
    float& outDirZ
) const noexcept {
    const float t = clampf(tRaw, 0.005f, 0.995f);
    const float dt = minf(0.02f, 1.2f / maxf(edge.length, 2.0f));
    const float t0 = clampf(t - dt * static_cast<float>(dir), 0.0f, 1.0f);
    const float t1 = clampf(t + dt * static_cast<float>(dir), 0.0f, 1.0f);

    const Vec3 pCenter = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], t);
    const Vec3 pBack   = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], t0);
    const Vec3 pAhead  = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], t1);

    const float tx = pAhead.x - pBack.x;
    const float tz = pAhead.z - pBack.z;
    const float hLen = hypot2f(tx, tz);
    const float inv = hLen > 1e-6f ? (1.0f / hLen) : 1.0f;
    outDirX = hLen > 1e-6f ? (tx * inv) : 0.0f;
    outDirZ = hLen > 1e-6f ? (tz * inv) : 1.0f;

    float lx = 0.0f, lz = 0.0f;
    computeLeftHandNormal(outDirX, outDirZ, lx, lz);
    const float wx = pCenter.x + lx * laneOff;
    const float wz = pCenter.z + lz * laneOff;
    const bool hasElev = (edge.startElevationOffset > 0.1f || edge.endElevationOffset > 0.1f) ||
        (edge.startNodeIdx >= 0 && edge.startNodeIdx < nodeCount && nodes[edge.startNodeIdx].elevationOffset > 0.1f) ||
        (edge.endNodeIdx >= 0 && edge.endNodeIdx < nodeCount && nodes[edge.endNodeIdx].elevationOffset > 0.1f);
    const float wy = hasElev
        ? sampleEdgeElevationY(edge, t, terrain)
        : sampleSurfaceY(wx, wz, pCenter.y, terrain);
    outPos = {wx, wy, wz};
}

void TrafficKernel::applyAxleAlignedPose(
    int32_t idx,
    float cx,
    float cz,
    float dirX,
    float dirZ,
    float fallbackY,
    const terrain::TerrainKernel* terrain,
    float dt,
    float explicitFrontY,
    float explicitRearY
) noexcept {
    const int32_t kind = maxi(0, mini(VEHICLE_ARCHETYPE_COUNT - 1, agentKind[idx]));
    const float halfWb = ARCHETYPE_DIMS[kind].wheelbase * 0.5f;

    const float fx = cx + dirX * halfWb;
    const float fz = cz + dirZ * halfWb;
    const float rx = cx - dirX * halfWb;
    const float rz = cz - dirZ * halfWb;

    const float yFront = (explicitFrontY > -1e8f) ? explicitFrontY : sampleSurfaceY(fx, fz, fallbackY, terrain);
    const float yRear  = (explicitRearY > -1e8f) ? explicitRearY : sampleSurfaceY(rx, rz, fallbackY, terrain);
    const float wy = (yFront + yRear) * 0.5f;

    const Vec3 fwd3D = Vec3(fx - rx, yFront - yRear, fz - rz).normalized({dirX, 0.0f, dirZ});
    const Vec3 worldUp{0.0f, 1.0f, 0.0f};
    const Vec3 right3D = Vec3::cross(worldUp, fwd3D).normalized({1.0f, 0.0f, 0.0f});
    const Vec3 up3D = Vec3::cross(fwd3D, right3D).normalized({0.0f, 1.0f, 0.0f});

    Quat baseQ = Quat::fromBasis(right3D, up3D, fwd3D).normalized();
    const float nextYaw = atan2f_det(dirX, dirZ);

    if (agentIsScooter[idx]) {
        const float dYaw = wrapAngleRad(nextYaw - agentPrevYaw[idx]);
        float targetLean = 0.0f;
        if (agentTurning[idx]) {
            targetLean = SCOOTER_MAX_LEAN_RAD;
        } else if (agentCurSpeed[idx] > 2.5f && dt > 1e-4f) {
            const float yawRate = dYaw / dt;
            targetLean = clampf(yawRate * agentCurSpeed[idx] * 0.042f, -SCOOTER_MAX_LEAN_RAD, SCOOTER_MAX_LEAN_RAD);
        }
        const float alpha = dt > 1e-4f ? clampf(1.0f - (1.0f / (1.0f + dt * 9.5f)), 0.08f, 0.45f) : 0.0f;
        agentLeanAngle[idx] = clampf(lerpf(agentLeanAngle[idx], targetLean, alpha), -SCOOTER_MAX_LEAN_RAD, SCOOTER_MAX_LEAN_RAD);
        if (absf(agentLeanAngle[idx]) > 1e-4f) {
            const Quat rollQ = quatFromAxisAngle({0.0f, 0.0f, 1.0f}, -agentLeanAngle[idx]);
            baseQ = quatMul(baseQ, rollQ).normalized();
        }
    } else {
        agentLeanAngle[idx] = 0.0f;
    }

    agentPosX[idx] = cx;
    agentPosY[idx] = wy;
    agentPosZ[idx] = cz;
    agentQuat[idx] = baseQ;
    agentPrevYaw[idx] = agentYaw[idx];
    agentYaw[idx] = nextYaw;
    agentPitch[idx] = asinf_det(clampf(fwd3D.y, -0.5f, 0.5f));
}

void TrafficKernel::placeAgentOnEdge(int32_t idx, const terrain::TerrainKernel* terrain, float dt) noexcept {
    const int32_t eIdx = agentEdgeIdx[idx];
    if (eIdx < 0 || eIdx >= edgeCount) return;
    const TrafficRoadEdge& edge = edges[eIdx];
    Vec3 pos;
    float dirX = 0.0f, dirZ = 1.0f;
    computeEdgeWorldPos(edge, agentT[idx], agentDir[idx], agentLaneOffset[idx], terrain, pos, dirX, dirZ);
    const bool hasElev = (edge.startElevationOffset > 0.1f || edge.endElevationOffset > 0.1f) ||
        (edge.startNodeIdx >= 0 && edge.startNodeIdx < nodeCount && nodes[edge.startNodeIdx].elevationOffset > 0.1f) ||
        (edge.endNodeIdx >= 0 && edge.endNodeIdx < nodeCount && nodes[edge.endNodeIdx].elevationOffset > 0.1f);
    if (hasElev) {
        const int32_t kind = maxi(0, mini(VEHICLE_ARCHETYPE_COUNT - 1, agentKind[idx]));
        const float halfWbT = (ARCHETYPE_DIMS[kind].wheelbase * 0.5f) / maxf(edge.length, 2.0f);
        const float dirF = static_cast<float>(agentDir[idx]);
        const float tFront = clampf(agentT[idx] + halfWbT * dirF, 0.0f, 1.0f);
        const float tRear  = clampf(agentT[idx] - halfWbT * dirF, 0.0f, 1.0f);
        const float yFront = sampleEdgeElevationY(edge, tFront, terrain);
        const float yRear  = sampleEdgeElevationY(edge, tRear, terrain);
        applyAxleAlignedPose(idx, pos.x, pos.z, dirX, dirZ, (yFront + yRear) * 0.5f, terrain, dt, yFront, yRear);
    } else {
        applyAxleAlignedPose(idx, pos.x, pos.z, dirX, dirZ, pos.y - 0.06f, terrain, dt);
    }
}

void TrafficKernel::rebuildSpatialIndex() noexcept {
    spatialGrid.clear(10.0f);
    for (int32_t i = 0; i < agentCount; ++i) {
        spatialGrid.insert(i, agentPosX[i], agentPosZ[i]);
    }
}

bool TrafficKernel::canSidePass(
    int32_t idxA,
    int32_t idxB,
    float dx,
    float dz,
    float fwdX,
    float fwdZ,
    bool nearJunction
) const noexcept {
    if (nearJunction || agentTurning[idxA] || agentTurning[idxB]) return false;
    if (agentIsScooter[idxA] == agentIsScooter[idxB]) return false;
    const float latDist = absf(dx * -fwdZ + dz * fwdX);
    const float minSideGap = agentHalfWidth[idxA] + agentHalfWidth[idxB] + 0.45f;
    return latDist > minSideGap;
}

bool TrafficKernel::isPositionClear(const Vec3& pos, float minClearM, int32_t excludeIdx, float nodeClearM) const noexcept {
    const float minSq = minClearM * minClearM;
    bool clear = true;
    spatialGrid.queryRadius(pos.x, pos.z, minClearM + 1.0f, [&](int32_t otherIdx) -> bool {
        if (otherIdx == excludeIdx) return true;
        if (absf(agentPosY[otherIdx] - pos.y) > 3.5f) return true;
        const Vec3 oPos{agentPosX[otherIdx], agentPosY[otherIdx], agentPosZ[otherIdx]};
        if (Vec3::distSq(pos, oPos) < minSq) {
            clear = false;
            return false;
        }
        return true;
    });
    if (!clear) return false;

    if (nodeClearM > 0.0f) {
        const float nSq = nodeClearM * nodeClearM;
        for (int32_t n = 0; n < nodeCount; ++n) {
            if (nodes[n].degree >= 2) {
                const float nodeY = nodes[n].pos.y + nodes[n].elevationOffset;
                if (absf(pos.y - nodeY) > 3.5f) continue;
                const float dx = pos.x - nodes[n].pos.x;
                const float dz = pos.z - nodes[n].pos.z;
                if (dx * dx + dz * dz < nSq) return false;
            }
        }
    }
    return true;
}

bool TrafficKernel::wouldMoveClipAny(int32_t idx, const Vec3& candPos) const noexcept {
    const Vec3 curPos{agentPosX[idx], agentPosY[idx], agentPosZ[idx]};
    const float fx = sinf_det(agentYaw[idx]);
    const float fz = cosf_det(agentYaw[idx]);
    const bool nearJunction = distToNearestJunction(candPos.x, candPos.y, candPos.z) <= INTERSECTION_PASS_EXCLUSION_M;
    bool clips = false;

    spatialGrid.queryRadius(candPos.x, candPos.z, COMMIT_BARRIER_M + 2.5f, [&](int32_t otherIdx) -> bool {
        if (otherIdx == idx) return true;
        if (absf(agentPosY[otherIdx] - candPos.y) > 3.5f) return true;
        const float dx = agentPosX[otherIdx] - candPos.x;
        const float dz = agentPosZ[otherIdx] - candPos.z;
        if (canSidePass(idx, otherIdx, dx, dz, fx, fz, nearJunction)) {
            return true;
        }
        const float sumHalfLen = agentHalfLength[idx] + agentHalfLength[otherIdx];
        const float barrierR = maxf(
            (agentIsScooter[idx] && agentIsScooter[otherIdx]) ? 3.2f : COMMIT_BARRIER_M,
            sumHalfLen + 1.15f
        );
        const float barrierSq = barrierR * barrierR;
        const Vec3 oPos{agentPosX[otherIdx], agentPosY[otherIdx], agentPosZ[otherIdx]};
        const float nextDistSq = Vec3::distSq(candPos, oPos);
        if (nextDistSq < barrierSq) {
            const float curDistSq = Vec3::distSq(curPos, oPos);
            if (nextDistSq <= curDistSq + 1e-4f) {
                clips = true;
                return false;
            }
        }
        return true;
    });

    if (!clips && hasPlayerObstacle != 0 && absf(playerObsY - candPos.y) <= 3.5f) {
        const Vec3 pPos{playerObsX, playerObsY, playerObsZ};
        const float dx = playerObsX - candPos.x;
        const float dz = playerObsZ - candPos.z;
        const float latDist = absf(dx * -fz + dz * fx);
        const float inPathWidth = agentHalfWidth[idx] + playerObsHalfWid + 0.90f;
        if (latDist <= inPathWidth) {
            const float barrierObs = maxf(3.6f, agentHalfLength[idx] + playerObsHalfLen + 0.85f);
            const float nextDistSq = Vec3::distSq(candPos, pPos);
            if (nextDistSq < barrierObs * barrierObs) {
                const float curDistSq = Vec3::distSq(curPos, pPos);
                if (nextDistSq <= curDistSq + 1e-4f) {
                    clips = true;
                }
            }
        }
    }
    return clips;
}

void TrafficKernel::setPlayerObstacle(int32_t active, float x, float y, float z) noexcept {
    hasPlayerObstacle = active ? 1 : 0;
    playerObsX = x;
    playerObsY = y;
    playerObsZ = z;
}

void TrafficKernel::setPlayerObstacleEx(
    int32_t active,
    float x, float y, float z,
    float fwdX, float fwdZ,
    float speed,
    float halfLen, float halfWid
) noexcept {
    hasPlayerObstacle = active ? 1 : 0;
    playerObsX = x;
    playerObsY = y;
    playerObsZ = z;
    const float fLen = hypot2f(fwdX, fwdZ);
    if (fLen > 1e-4f) {
        playerObsFwdX = fwdX / fLen;
        playerObsFwdZ = fwdZ / fLen;
    } else {
        playerObsFwdX = 0.0f;
        playerObsFwdZ = 1.0f;
    }
    playerObsSpeed = speed;
    playerObsHalfLen = maxf(0.6f, halfLen);
    playerObsHalfWid = maxf(0.3f, halfWid);
}

void TrafficKernel::clearPedestrianYields() noexcept {
    pedYieldCount = 0;
}

void TrafficKernel::addPedestrianYield(float x, float z) noexcept {
    if (pedYieldCount >= MAX_PED_YIELDS) return;
    pedYieldX[pedYieldCount] = x;
    pedYieldZ[pedYieldCount] = z;
    pedYieldCount++;
}

bool TrafficKernel::removeAgent(int32_t idx) noexcept {
    if (idx < 0 || idx >= agentCount) return false;
    releaseNodeLock(idx);
    const int32_t last = agentCount - 1;
    if (idx != last) {
        const int32_t lastLockNode = agentLockedNodeIdx[last];
        if (lastLockNode >= 0 && lastLockNode < nodeCount && nodes[lastLockNode].lockOwnerAgentIdx == last) {
            nodes[lastLockNode].lockOwnerAgentIdx = idx;
        }
        agentId[idx] = agentId[last];
        agentKind[idx] = agentKind[last];
        agentArchetypeId[idx] = agentArchetypeId[last];
        agentIsScooter[idx] = agentIsScooter[last];
        agentHalfLength[idx] = agentHalfLength[last];
        agentHalfWidth[idx] = agentHalfWidth[last];
        agentLaneBiasLeft[idx] = agentLaneBiasLeft[last];
        agentEdgeIdx[idx] = agentEdgeIdx[last];
        agentT[idx] = agentT[last];
        agentDir[idx] = agentDir[last];
        agentMaxSpeed[idx] = agentMaxSpeed[last];
        agentCurSpeed[idx] = agentCurSpeed[last];
        agentLaneOffset[idx] = agentLaneOffset[last];
        agentPosX[idx] = agentPosX[last];
        agentPosY[idx] = agentPosY[last];
        agentPosZ[idx] = agentPosZ[last];
        agentYaw[idx] = agentYaw[last];
        agentPrevYaw[idx] = agentPrevYaw[last];
        agentPitch[idx] = agentPitch[last];
        agentLeanAngle[idx] = agentLeanAngle[last];
        agentWetSpeedMult[idx] = agentWetSpeedMult[last];
        agentQuat[idx] = agentQuat[last];
        agentBraking[idx] = agentBraking[last];
        agentFlags[idx] = agentFlags[last];
        agentStuckTimer[idx] = agentStuckTimer[last];
        agentLockedNodeIdx[idx] = agentLockedNodeIdx[last];
        agentTurning[idx] = agentTurning[last];
        agentTurnCenter[idx] = agentTurnCenter[last];
        agentTurnStartAng[idx] = agentTurnStartAng[last];
        agentTurnProgress[idx] = agentTurnProgress[last];
        agentTurnRadius[idx] = agentTurnRadius[last];
        agentColorIndex[idx] = agentColorIndex[last];
    }
    agentCount--;
    rebuildSpatialIndex();
    return true;
}

void TrafficKernel::releaseNodeLock(int32_t idx) noexcept {
    const int32_t nIdx = agentLockedNodeIdx[idx];
    if (nIdx >= 0 && nIdx < nodeCount && nodes[nIdx].lockOwnerAgentIdx == idx) {
        nodes[nIdx].lockOwnerAgentIdx = -1;
    }
    agentLockedNodeIdx[idx] = -1;
}

int32_t TrafficKernel::rebuildAgents(int32_t targetCount, const terrain::TerrainKernel* terrain) noexcept {
    agentCount = 0;
    for (int32_t n = 0; n < nodeCount; ++n) {
        nodes[n].lockOwnerAgentIdx = -1;
    }
    spatialGrid.clear(10.0f);

    if (edgeCount == 0 || targetCount <= 0) {
        writeOutputMatrices(false);
        return 0;
    }

    const int32_t clampedTarget = mini(MAX_TRAFFIC_VEHICLES, targetCount);
    const int32_t maxAttempts = mini(72, maxi(28, edgeCount * 6));

    for (int32_t i = 0; i < clampedTarget; ++i) {
        int32_t kind = FLEET_SLOTS[agentCount % 100];
        bool isScooter = ARCHETYPE_DIMS[kind].isScooter != 0;

        int32_t chosenEdge = -1;
        float chosenT = 0.5f;
        int32_t chosenDir = 1;
        float chosenLane = 1.8f;
        float chosenBias = 0.0f;

        for (int32_t attempt = 0; attempt < maxAttempts; ++attempt) {
            const int32_t eIdx = (i + attempt) % edgeCount;
            const TrafficRoadEdge& edge = edges[eIdx];
            const int32_t dir = ((i + attempt) % 2 == 0) ? 1 : -1;
            const int32_t effKind = (kind == 3 && edge.roadTypeCode == 3) ? 0 : kind;
            const bool effScooter = ARCHETYPE_DIMS[effKind].isScooter != 0;
            float biasLeft = 0.0f;
            const float laneOff = computeLaneOffset(edge, effScooter, &biasLeft);
            const float safeMarginT = minf(0.32f, (STOP_LINE_OFFSET_M + 1.5f) / maxf(edge.length, 12.0f));
            const float spanT = maxf(0.12f, 1.0f - safeMarginT * 2.0f);
            const float t = safeMarginT + seededHash(static_cast<float>((i + 1) * 37 + attempt * 19 + 5)) * spanT;

            Vec3 candPos;
            float dx = 0.0f, dz = 1.0f;
            computeEdgeWorldPos(edge, t, dir, laneOff, terrain, candPos, dx, dz);
            const float spawnClear = effScooter ? 8.5f : SPAWN_CLEARANCE_M;
            if (isPositionClear(candPos, spawnClear, -1, STOP_LINE_OFFSET_M)) {
                chosenEdge = eIdx;
                chosenT = t;
                chosenDir = dir;
                chosenLane = laneOff;
                chosenBias = biasLeft;
                kind = effKind;
                isScooter = effScooter;
                break;
            }
        }

        if (chosenEdge < 0) continue;

        const int32_t slot = agentCount++;
        const VehicleArchetypeDim& dim = ARCHETYPE_DIMS[kind];

        float maxSpd = 9.8f;
        if (kind == 0) maxSpd = 9.8f;
        else if (kind == 1) maxSpd = 9.4f;
        else if (kind == 2) maxSpd = 10.8f;
        else if (kind == 3) maxSpd = 7.4f;
        else if (kind == 4) maxSpd = 9.2f;
        else maxSpd = 10.2f;

        if (edges[chosenEdge].roadTypeCode == 3) {
            maxSpd *= isScooter ? 0.78f : 0.62f;
        } else if (edges[chosenEdge].roadTypeCode == 0) {
            maxSpd *= isScooter ? 1.15f : 1.18f;
        }

        agentId[slot] = slot + 1;
        agentKind[slot] = kind;
        agentArchetypeId[slot] = static_cast<uint8_t>(kind);
        agentIsScooter[slot] = dim.isScooter;
        agentHalfLength[slot] = dim.halfLength;
        agentHalfWidth[slot] = dim.halfWidth;
        agentLaneBiasLeft[slot] = chosenBias;
        agentEdgeIdx[slot] = chosenEdge;
        agentT[slot] = chosenT;
        agentDir[slot] = chosenDir;
        agentMaxSpeed[slot] = maxSpd;
        agentCurSpeed[slot] = maxSpd * 0.7f;
        agentLaneOffset[slot] = chosenLane;
        agentPrevYaw[slot] = 0.0f;
        agentYaw[slot] = 0.0f;
        agentLeanAngle[slot] = 0.0f;
        agentWetSpeedMult[slot] = isScooter ? SCOOTER_WET_SPEED_MULT : CAR_WET_SPEED_MULT;
        agentBraking[slot] = 0;
        agentFlags[slot] = isScooter ? TRAFFIC_FLAG_IS_SCOOTER : 0u;
        agentStuckTimer[slot] = 0.0f;
        agentLockedNodeIdx[slot] = -1;
        agentTurning[slot] = 0;
        agentTurnProgress[slot] = 0.0f;
        agentTurnRadius[slot] = maxf(isScooter ? 2.4f : 2.8f, chosenLane + (isScooter ? 0.8f : 1.2f));
        agentColorIndex[slot] = (kind == 3) ? ((slot % 2 == 0) ? 0 : 6) : (slot % 8);

        placeAgentOnEdge(slot, terrain, 0.0f);
        agentPrevYaw[slot] = agentYaw[slot];
        spatialGrid.insert(slot, agentPosX[slot], agentPosZ[slot]);
    }

    writeOutputMatrices(false);
    return agentCount;
}

bool TrafficKernel::relocateDeadlocked(int32_t idx, const terrain::TerrainKernel* terrain) noexcept {
    if (edgeCount == 0) return false;
    releaseNodeLock(idx);

    const Vec3 oldPos{agentPosX[idx], agentPosY[idx], agentPosZ[idx]};
    const bool isScooter = agentIsScooter[idx] != 0;
    int32_t bestEdge = -1;
    float bestT = 0.5f;
    int32_t bestDir = 1;
    float bestLane = agentLaneOffset[idx];
    float bestBias = agentLaneBiasLeft[idx];
    float bestDistSq = -1.0f;

    const int32_t maxAttempts = mini(40, maxi(16, edgeCount * 4));
    for (int32_t attempt = 0; attempt < maxAttempts; ++attempt) {
        const int32_t eIdx = (idx + simTick + attempt) % edgeCount;
        const TrafficRoadEdge& edge = edges[eIdx];
        if (agentKind[idx] == 3 && edge.roadTypeCode == 3) continue;

        const int32_t dir = ((attempt + simTick) % 2 == 0) ? 1 : -1;
        float biasLeft = 0.0f;
        const float laneOff = computeLaneOffset(edge, isScooter, &biasLeft);
        const float safeMarginT = minf(0.32f, (STOP_LINE_OFFSET_M + 2.0f) / maxf(edge.length, 12.0f));
        const float spanT = maxf(0.12f, 1.0f - safeMarginT * 2.0f);
        const float t = safeMarginT + seededHash(static_cast<float>((idx + 1) * 53 + simTick * 17 + attempt * 29)) * spanT;

        Vec3 candPos;
        float dx = 0.0f, dz = 1.0f;
        computeEdgeWorldPos(edge, t, dir, laneOff, terrain, candPos, dx, dz);
        if (isPositionClear(candPos, isScooter ? 8.5f : SPAWN_CLEARANCE_M, idx, STOP_LINE_OFFSET_M)) {
            const float dSq = Vec3::distSq(candPos, oldPos);
            if (dSq > bestDistSq) {
                bestDistSq = dSq;
                bestEdge = eIdx;
                bestT = t;
                bestDir = dir;
                bestLane = laneOff;
                bestBias = biasLeft;
            }
        }
    }

    if (bestEdge < 0) return false;

    agentEdgeIdx[idx] = bestEdge;
    agentT[idx] = bestT;
    agentDir[idx] = bestDir;
    agentLaneOffset[idx] = bestLane;
    agentLaneBiasLeft[idx] = bestBias;
    agentTurning[idx] = 0;
    agentStuckTimer[idx] = 0.0f;
    agentCurSpeed[idx] = agentMaxSpeed[idx] * 0.45f;
    agentLeanAngle[idx] = 0.0f;
    agentBraking[idx] = 0;
    placeAgentOnEdge(idx, terrain, 0.0f);
    agentPrevYaw[idx] = agentYaw[idx];
    return true;
}

bool TrafficKernel::isSignalizedIntersectionNode(int32_t nodeIdx) const noexcept {
    if (nodeIdx < 0 || nodeIdx >= nodeCount) return false;
    const TrafficRoadNode& node = nodes[nodeIdx];
    if (node.elevationOffset >= 2.5f || node.isRoundabout != 0) return false;
    if (nodeSignalOverrideActive[nodeIdx] != 0) return true;
    if (node.degree < 3) return false;
    for (int32_t c = 0; c < node.degree; ++c) {
        const int32_t eIdx = node.connectedEdgeIndices[c];
        if (eIdx >= 0 && eIdx < edgeCount && edges[eIdx].roadTypeCode <= 1) {
            return true;
        }
    }
    return false;
}

uint8_t TrafficKernel::evaluateNodeSignalPhase(int32_t nodeIdx) const noexcept {
    if (nodeIdx < 0 || nodeIdx >= nodeCount) return APILL_EW_GREEN;
    if (nodeSignalOverrideActive[nodeIdx] != 0) {
        return nodeSignalOverridePhase[nodeIdx];
    }
    if (!isSignalizedIntersectionNode(nodeIdx)) return APILL_EW_GREEN;

    const float green = maxf(3.0f, signalGreenSec);
    const float yellow = maxf(1.0f, signalYellowSec);
    const float halfCycle = green + yellow;
    const float fullCycle = halfCycle * 2.0f;
    const float phaseTime = signalClock + static_cast<float>(nodeIdx % 4) * 1.5f;
    const float modT = phaseTime - floorf_fast(phaseTime / fullCycle) * fullCycle;

    if (modT < green) return APILL_EW_GREEN;
    if (modT < halfCycle) return APILL_EW_YELLOW;
    if (modT < halfCycle + green) return APILL_NS_GREEN;
    return APILL_NS_YELLOW;
}

void TrafficKernel::step(
    float deltaTime,
    const terrain::TerrainKernel* terrain,
    bool buildHeadlightBeams,
    const FloodSimulationKernel* flood
) noexcept {
    if (edgeCount == 0 || agentCount == 0) return;
    const float dt = clampf(deltaTime, 0.0f, 0.08f);
    if (dt <= 0.0f) return;
    simTick++;
    signalClock += dt;
    outYieldingSignalCount = 0;

    // 0. Update ABI 560 4-phase APILL intersection traffic signals (N-S vs E-W + 2.5s yellow clearance)
    for (int32_t n = 0; n < nodeCount; ++n) {
        nodeSignalPhase[n] = evaluateNodeSignalPhase(n);
    }

    // Daily activity schedule speed factor (morning/evening commute vs late night)
    float scheduleSpeedScale = 1.0f;
    if ((timeOfDay >= 7.0f && timeOfDay <= 9.0f) || (timeOfDay >= 16.5f && timeOfDay <= 19.0f)) {
        scheduleSpeedScale = 1.05f;
    } else if (timeOfDay >= 22.5f || timeOfDay < 5.0f) {
        scheduleSpeedScale = 0.78f;
    }

    const bool checkFlood = (flood != nullptr) && (flood->outMaxDepthM > 0.05f);

    rebuildSpatialIndex();

    // 1. Release stale Intersection Slot Locks once owner clears > 7.0m past node center
    for (int32_t n = 0; n < nodeCount; ++n) {
        const int32_t owner = nodes[n].lockOwnerAgentIdx;
        if (owner < 0 || owner >= agentCount) {
            nodes[n].lockOwnerAgentIdx = -1;
            continue;
        }
        const float dNode = hypot2f(agentPosX[owner] - nodes[n].pos.x, agentPosZ[owner] - nodes[n].pos.z);
        if (dNode > INTERSECTION_LOCK_RADIUS_M + 1.0f) {
            nodes[n].lockOwnerAgentIdx = -1;
            if (agentLockedNodeIdx[owner] == n) agentLockedNodeIdx[owner] = -1;
        }
    }

    for (int32_t i = 0; i < agentCount; ++i) {
        const int32_t eIdx = agentEdgeIdx[i];
        if (eIdx < 0 || eIdx >= edgeCount) continue;
        const TrafficRoadEdge& edge = edges[eIdx];

        const Vec3 posA{agentPosX[i], agentPosY[i], agentPosZ[i]};
        const Vec3 fwdA{sinf_det(agentYaw[i]), 0.0f, cosf_det(agentYaw[i])};
        const bool isScooterA = agentIsScooter[i] != 0;
        const float wetMult = wetnessFactor > 0.01f
            ? lerpf(1.0f, agentWetSpeedMult[i], wetnessFactor)
            : 1.0f;

        uint8_t flags = isScooterA ? TRAFFIC_FLAG_IS_SCOOTER : 0u;
        float speedLimit = agentMaxSpeed[i] * scheduleSpeedScale * wetMult;
        bool hardHold = false;
        bool braking = false;
        const bool nearJunction = distToNearestJunction(posA.x, posA.y, posA.z) <= INTERSECTION_PASS_EXCLUSION_M;

        // O(1) SpatialHash Unified Global 3D Anti-Collision (Cars <-> Cars, Scooters <-> Scooters, Cars <-> Scooters)
        spatialGrid.queryRadius(posA.x, posA.z, CONE_DETECT_M + 3.0f, [&](int32_t j) -> bool {
            if (j == i) return true;
            if (absf(agentPosY[j] - posA.y) > 3.5f) return true;
            const Vec3 delta{agentPosX[j] - posA.x, agentPosY[j] - posA.y, agentPosZ[j] - posA.z};
            if (canSidePass(i, j, delta.x, delta.z, fwdA.x, fwdA.z, nearJunction)) {
                return true;
            }

            const float sumHalfLen = agentHalfLength[i] + agentHalfLength[j];
            const bool bothScooters = isScooterA && (agentIsScooter[j] != 0);
            const float dynStopR = bothScooters
                ? maxf(3.8f, sumHalfLen + 1.95f)
                : maxf(STOP_DISTANCE_M, sumHalfLen + 2.0f);
            const float dynDetectR = maxf(CONE_DETECT_M, dynStopR + 2.8f);
            const float dynHardR = maxf(bothScooters ? 3.4f : 4.0f, minf(HARD_SEPARATION_M, sumHalfLen + 1.65f));

            const float dist = delta.length();
            if (dist >= dynDetectR) return true;

            const float invD = dist > 1e-4f ? (1.0f / dist) : 0.0f;
            const float forwardDot = Vec3::dot(delta, fwdA) * invD;

            if (dist < dynHardR) {
                if (forwardDot > 0.05f || (absf(forwardDot) <= 0.05f && agentId[i] > agentId[j])) {
                    hardHold = true;
                    speedLimit = 0.0f;
                    braking = true;
                    return false;
                }
            }
            if (forwardDot > 0.45f) {
                braking = true;
                if (dist <= dynStopR) {
                    speedLimit = 0.0f;
                } else {
                    const float factor = (dist - dynStopR) / maxf(0.5f, dynDetectR - dynStopR);
                    speedLimit = minf(speedLimit, agentMaxSpeed[i] * factor);
                }
            }
            return true;
        });

        // Unified player vehicle obstacle priority braking (applies to BOTH cars & scooters)
        if (hasPlayerObstacle != 0 && !hardHold && absf(playerObsY - posA.y) <= 3.5f) {
            const Vec3 pDelta{playerObsX - posA.x, playerObsY - posA.y, playerObsZ - posA.z};
            const float safeStopDist = agentHalfLength[i] + playerObsHalfLen + 2.2f;
            const float detectDist = safeStopDist + 3.5f;
            const float hardBarrier = agentHalfLength[i] + playerObsHalfLen + 0.85f;
            const float pDist = pDelta.length();
            if (pDist < detectDist) {
                const float invD = pDist > 1e-4f ? (1.0f / pDist) : 0.0f;
                const float forwardDot = Vec3::dot(pDelta, fwdA) * invD;
                const float latDist = absf(pDelta.x * -fwdA.z + pDelta.z * fwdA.x);
                const float inPathWidth = agentHalfWidth[i] + playerObsHalfWid + 0.90f;
                if (latDist <= inPathWidth || forwardDot > 0.72f) {
                    if (pDist < hardBarrier && forwardDot > 0.05f) {
                        hardHold = true;
                        speedLimit = 0.0f;
                        braking = true;
                    } else if (forwardDot > 0.35f) {
                        braking = true;
                        if (pDist <= safeStopDist) {
                            speedLimit = 0.0f;
                        } else {
                            const float factor = (pDist - safeStopDist) / maxf(0.5f, detectDist - safeStopDist);
                            speedLimit = minf(speedLimit, agentMaxSpeed[i] * clampf(factor, 0.0f, 1.0f));
                        }
                    }
                }
            }
        }

        // Cul-de-sac smooth 180-deg turnaround
        if (agentTurning[i]) {
            flags |= TRAFFIC_FLAG_TURNING;
            if (hardHold || speedLimit <= 0.1f) {
                agentCurSpeed[i] = 0.0f;
                agentBraking[i] = 1;
                agentFlags[i] = flags | TRAFFIC_FLAG_BRAKING;
                agentLeanAngle[i] = lerpf(agentLeanAngle[i], 0.0f, 0.25f);
                agentStuckTimer[i] += dt;
                if (agentStuckTimer[i] > DEADLOCK_TIMEOUT_S) relocateDeadlocked(i, terrain);
                continue;
            }
            const float arcSpeed = minf(speedLimit, maxf(3.0f, agentMaxSpeed[i] * 0.45f));
            const float arcLen = PI * agentTurnRadius[i];
            const float nextProg = agentTurnProgress[i] + (arcSpeed * dt) / maxf(1.0f, arcLen);
            if (nextProg >= 1.0f) {
                const int32_t nextDir = (agentDir[i] == 1) ? -1 : 1;
                const float nextT = (nextDir == 1) ? 0.04f : 0.96f;
                Vec3 candPos;
                float dx = 0.0f, dz = 1.0f;
                computeEdgeWorldPos(edge, nextT, nextDir, agentLaneOffset[i], terrain, candPos, dx, dz);
                if (wouldMoveClipAny(i, candPos)) {
                    agentCurSpeed[i] = 0.0f;
                    agentBraking[i] = 1;
                    agentFlags[i] = flags | TRAFFIC_FLAG_BRAKING;
                    agentStuckTimer[i] += dt;
                    if (agentStuckTimer[i] > DEADLOCK_TIMEOUT_S) relocateDeadlocked(i, terrain);
                    continue;
                }
                agentTurning[i] = 0;
                agentDir[i] = nextDir;
                agentT[i] = nextT;
                agentCurSpeed[i] = arcSpeed;
                agentStuckTimer[i] = 0.0f;
                placeAgentOnEdge(i, terrain, dt);
                agentFlags[i] = flags;
                releaseNodeLock(i);
            } else {
                const float ang = agentTurnStartAng[i] - nextProg * PI;
                const float wx = agentTurnCenter[i].x + cosf_det(ang) * agentTurnRadius[i];
                const float wz = agentTurnCenter[i].z + sinf_det(ang) * agentTurnRadius[i];
                const float wy = sampleSurfaceY(wx, wz, agentTurnCenter[i].y, terrain);
                const Vec3 candPos{wx, wy, wz};
                if (wouldMoveClipAny(i, candPos)) {
                    agentCurSpeed[i] = 0.0f;
                    agentBraking[i] = 1;
                    agentFlags[i] = flags | TRAFFIC_FLAG_BRAKING;
                    agentStuckTimer[i] += dt;
                    if (agentStuckTimer[i] > DEADLOCK_TIMEOUT_S) relocateDeadlocked(i, terrain);
                    continue;
                }
                agentTurnProgress[i] = nextProg;
                agentCurSpeed[i] = arcSpeed;
                agentStuckTimer[i] = 0.0f;
                applyAxleAlignedPose(i, wx, wz, sinf_det(ang), -cosf_det(ang), agentTurnCenter[i].y, terrain, dt);
                agentFlags[i] = flags;
            }
            continue;
        }

        // 2. Intersection Slot Lock + Traffic Signal check
        const int32_t arrivalNodeIdx = (agentDir[i] == 1) ? edge.endNodeIdx : edge.startNodeIdx;
        float targetSpeed = speedLimit;
        bool isBraking = braking;
        bool holdingAtRedSignal = false;
        const float distToEnd = ((agentDir[i] == 1) ? (1.0f - agentT[i]) : agentT[i]) * edge.length;

        if (arrivalNodeIdx >= 0 && arrivalNodeIdx < nodeCount) {
            TrafficRoadNode& node = nodes[arrivalNodeIdx];
            const float nodeY = node.pos.y + node.elevationOffset;
            const float distToNode = hypot2f(posA.x - node.pos.x, posA.z - node.pos.z);

            if (absf(posA.y - nodeY) <= 3.5f && distToNode <= STOP_LINE_OFFSET_M + 6.0f) {
                const int32_t curOwner = node.lockOwnerAgentIdx;
                bool signalHold = false;
                const bool hasSignalControl = signalsEnabled != 0 && isSignalizedIntersectionNode(arrivalNodeIdx);
                if (hasSignalControl && curOwner != i && distToNode >= STOP_LINE_OFFSET_M - 0.5f) {
                    const bool approachIsEW = absf(fwdA.x) >= absf(fwdA.z);
                    const uint8_t phase = nodeSignalPhase[arrivalNodeIdx];
                    if (approachIsEW) {
                        // E-W holds on NS_GREEN (red), NS_YELLOW (red), and stops before stop-line on EW_YELLOW (2.5s clearance)
                        const bool isRedForEW = (phase == APILL_NS_GREEN || phase == APILL_NS_YELLOW);
                        const bool isYellowYieldForEW = (phase == APILL_EW_YELLOW && distToNode >= STOP_LINE_OFFSET_M + 0.25f);
                        signalHold = isRedForEW || isYellowYieldForEW;
                    } else {
                        // N-S holds on EW_GREEN (red), EW_YELLOW (red), and stops before stop-line on NS_YELLOW (2.5s clearance)
                        const bool isRedForNS = (phase == APILL_EW_GREEN || phase == APILL_EW_YELLOW);
                        const bool isYellowYieldForNS = (phase == APILL_NS_YELLOW && distToNode >= STOP_LINE_OFFSET_M + 0.25f);
                        signalHold = isRedForNS || isYellowYieldForNS;
                    }
                }

                bool otherInside = false;
                if (curOwner != i && !signalHold) {
                    spatialGrid.queryRadius(node.pos.x, node.pos.z, INTERSECTION_LOCK_RADIUS_M, [&](int32_t j) -> bool {
                        if (j != i && absf(agentPosY[j] - posA.y) <= 3.5f) {
                            otherInside = true;
                            return false;
                        }
                        return true;
                    });
                }

                if (signalHold || (curOwner >= 0 && curOwner != i) || (curOwner != i && otherInside)) {
                    holdingAtRedSignal = signalHold;
                    if (signalHold) {
                        flags |= TRAFFIC_FLAG_YIELDING_SIGNAL;
                        outYieldingSignalCount++;
                    }
                    if (distToNode <= STOP_LINE_OFFSET_M + 0.8f) {
                        targetSpeed = 0.0f;
                        isBraking = true;
                    } else {
                        const float ramp = clampf((distToNode - STOP_LINE_OFFSET_M) / 5.5f, 0.0f, 1.0f);
                        targetSpeed = minf(targetSpeed, agentMaxSpeed[i] * ramp);
                        isBraking = true;
                    }
                } else if (curOwner < 0 && distToNode <= STOP_LINE_OFFSET_M + 1.5f && !hardHold) {
                    releaseNodeLock(i);
                    node.lockOwnerAgentIdx = i;
                    agentLockedNodeIdx[i] = arrivalNodeIdx;
                }
            }
        }

        if (distToEnd < 8.5f && targetSpeed > 0.0f) {
            targetSpeed = minf(targetSpeed, agentMaxSpeed[i] * 0.6f);
        }

        // 2b. Optional flood water depth slowdown
        if (checkFlood) {
            const float depth = flood->getWaterDepthAt(posA.x, posA.z);
            if (depth > 0.05f) {
                const float fScale = lerpf(0.55f, 0.22f, clampf((depth - 0.05f) / 0.35f, 0.0f, 1.0f));
                targetSpeed = minf(targetSpeed, agentMaxSpeed[i] * fScale);
                flags |= TRAFFIC_FLAG_IN_FLOOD;
                isBraking = true;
            }
        }

        // 2c. Pedestrian crosswalk yield near ground/hillside intersections (skipped on elevated flyovers)
        if (pedYieldCount > 0 && arrivalNodeIdx >= 0 && arrivalNodeIdx < nodeCount && nodes[arrivalNodeIdx].elevationOffset < 2.5f) {
            const float dNodeCheck = hypot2f(posA.x - nodes[arrivalNodeIdx].pos.x, posA.z - nodes[arrivalNodeIdx].pos.z);
            if (dNodeCheck <= 9.0f && dNodeCheck > 2.5f) {
                for (int32_t pi = 0; pi < pedYieldCount; ++pi) {
                    const float pdx = pedYieldX[pi] - posA.x;
                    const float pdz = pedYieldZ[pi] - posA.z;
                    const float pd = hypot2f(pdx, pdz);
                    if (pd > 0.05f && pd <= 4.2f) {
                        const float dot = (pdx * fwdA.x + pdz * fwdA.z) / pd;
                        if (dot > 0.45f) {
                            targetSpeed = 0.0f;
                            isBraking = true;
                            flags |= TRAFFIC_FLAG_YIELDING_PED;
                            break;
                        }
                    }
                }
            }
        }

        if (hardHold) {
            agentCurSpeed[i] = 0.0f;
            agentBraking[i] = 1;
            flags |= TRAFFIC_FLAG_BRAKING;
        } else {
            agentBraking[i] = isBraking ? 1 : 0;
            if (isBraking) flags |= TRAFFIC_FLAG_BRAKING;
            const float accel = (targetSpeed < agentCurSpeed[i]) ? 18.0f : 5.2f;
            if (agentCurSpeed[i] < targetSpeed) {
                agentCurSpeed[i] = minf(targetSpeed, agentCurSpeed[i] + accel * dt);
            } else {
                agentCurSpeed[i] = maxf(targetSpeed, agentCurSpeed[i] - accel * dt);
            }
        }
        agentFlags[i] = flags;

        // 3. Deadlock Recovery (> 7.0s stationary outside active signal cycle)
        if (agentCurSpeed[i] < 0.05f) {
            if (isScooterA && absf(agentLeanAngle[i]) > 1e-4f) {
                agentLeanAngle[i] = lerpf(agentLeanAngle[i], 0.0f, 0.25f);
            }
            agentStuckTimer[i] += holdingAtRedSignal ? (dt * 0.35f) : dt;
            if (agentStuckTimer[i] > DEADLOCK_TIMEOUT_S) {
                relocateDeadlocked(i, terrain);
            }
            continue;
        } else {
            agentStuckTimer[i] = 0.0f;
        }

        const float deltaT = (agentCurSpeed[i] * dt) / maxf(edge.length, 1.0f);
        const float nextT = agentT[i] + deltaT * static_cast<float>(agentDir[i]);

        if (nextT >= 0.985f || nextT <= 0.015f) {
            int32_t candEdges[MAX_NODE_DEGREE];
            int32_t candCount = 0;
            if (arrivalNodeIdx >= 0 && arrivalNodeIdx < nodeCount) {
                const TrafficRoadNode& node = nodes[arrivalNodeIdx];
                for (int32_t c = 0; c < node.degree; ++c) {
                    const int32_t ce = node.connectedEdgeIndices[c];
                    if (ce == eIdx || ce < 0 || ce >= edgeCount) continue;
                    if (agentKind[i] == 3 && edges[ce].roadTypeCode == 3) continue;
                    candEdges[candCount++] = ce;
                }
            }

            if (candCount > 0) {
                const int32_t startPick = static_cast<int32_t>(
                    seededHash(static_cast<float>((i + 1) * 19 + simTick) + floorf_fast(posA.x + posA.z)) * static_cast<float>(candCount)
                ) % candCount;
                bool transitioned = false;
                for (int32_t c = 0; c < candCount; ++c) {
                    const int32_t nextEdgeIdx = candEdges[(startPick + c) % candCount];
                    const TrafficRoadEdge& nextEdge = edges[nextEdgeIdx];
                    const int32_t nextDir = (nextEdge.startNodeIdx == arrivalNodeIdx) ? 1 : -1;
                    const float entryT = (nextDir == 1) ? 0.025f : 0.975f;
                    float nextBias = 0.0f;
                    const float nextLane = computeLaneOffset(nextEdge, isScooterA, &nextBias);

                    Vec3 candPos;
                    float dx = 0.0f, dz = 1.0f;
                    computeEdgeWorldPos(nextEdge, entryT, nextDir, nextLane, terrain, candPos, dx, dz);
                    if (isPositionClear(candPos, isScooterA ? 4.8f : 6.2f, i, 0.0f)) {
                        agentEdgeIdx[i] = nextEdgeIdx;
                        agentDir[i] = nextDir;
                        agentT[i] = entryT;
                        agentLaneOffset[i] = nextLane;
                        agentLaneBiasLeft[i] = nextBias;
                        placeAgentOnEdge(i, terrain, dt);
                        transitioned = true;
                        break;
                    }
                }
                if (!transitioned) {
                    agentCurSpeed[i] = 0.0f;
                    agentBraking[i] = 1;
                    agentFlags[i] |= TRAFFIC_FLAG_BRAKING;
                    agentStuckTimer[i] += dt;
                }
            } else {
                const Vec3 nodePos = (arrivalNodeIdx >= 0 && arrivalNodeIdx < nodeCount)
                    ? nodes[arrivalNodeIdx].pos
                    : sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], agentDir[i] == 1 ? 1.0f : 0.0f);
                agentTurning[i] = 1;
                agentTurnCenter[i] = nodePos;
                agentTurnRadius[i] = maxf(isScooterA ? 2.4f : 2.8f, agentLaneOffset[i]);
                agentTurnStartAng[i] = atan2f_det(posA.z - nodePos.z, posA.x - nodePos.x);
                agentTurnProgress[i] = 0.0f;
                agentFlags[i] |= TRAFFIC_FLAG_TURNING;
            }
        } else {
            Vec3 candPos;
            float dx = 0.0f, dz = 1.0f;
            computeEdgeWorldPos(edge, nextT, agentDir[i], agentLaneOffset[i], terrain, candPos, dx, dz);
            if (wouldMoveClipAny(i, candPos)) {
                agentCurSpeed[i] = 0.0f;
                agentBraking[i] = 1;
                agentFlags[i] |= TRAFFIC_FLAG_BRAKING;
                agentStuckTimer[i] += dt;
            } else {
                agentT[i] = nextT;
                placeAgentOnEdge(i, terrain, dt);
            }
        }
    }

    writeOutputMatrices(buildHeadlightBeams);
}

void TrafficKernel::writeOutputMatrices(bool buildHeadlightBeams) noexcept {
    for (int32_t k = 0; k < VEHICLE_ARCHETYPE_COUNT; ++k) {
        archetypeCounts[k] = 0;
    }

    const Vec3 unitScale{1.0f, 1.0f, 1.0f};
    for (int32_t i = 0; i < agentCount; ++i) {
        const int32_t kind = maxi(0, mini(VEHICLE_ARCHETYPE_COUNT - 1, agentKind[i]));
        const int32_t slot = archetypeCounts[kind]++;
        const Vec3 pos{agentPosX[i], agentPosY[i], agentPosZ[i]};
        const Quat& q = agentQuat[i];
        const VehicleArchetypeDim& dim = ARCHETYPE_DIMS[kind];
        const bool isScooter = dim.isScooter != 0;

        writeComposeMat4(&bodyMatrices[kind][slot * 16], pos, q, unitScale);
        bodyColorIndices[kind][slot] = agentColorIndex[i];

        const Vec3 shadowScale{dim.width * (isScooter ? 1.25f : 1.12f), 1.0f, dim.length * 1.08f};
        writeComposeMat4(&shadowMatrices[i * 16], pos, q, shadowScale);

        if (buildHeadlightBeams) {
            const Vec3 beamScale{maxf(0.45f, dim.width / 1.76f), 1.0f, dim.length / 4.48f};
            writeComposeMat4(&beamMatrices[i * 16], pos, q, beamScale);
        }

        // Packed linear transform buffer stride = 9: [x, y, z, yaw, pitch, rollLean, speed, flags, archetypeId]
        const int32_t base = i * TRAFFIC_TRANSFORM_STRIDE;
        agentTransforms[base + 0] = agentPosX[i];
        agentTransforms[base + 1] = agentPosY[i];
        agentTransforms[base + 2] = agentPosZ[i];
        agentTransforms[base + 3] = agentYaw[i];
        agentTransforms[base + 4] = agentPitch[i];
        agentTransforms[base + 5] = agentLeanAngle[i];
        agentTransforms[base + 6] = agentCurSpeed[i];
        agentTransforms[base + 7] = static_cast<float>(agentFlags[i]);
        agentTransforms[base + 8] = static_cast<float>(kind);
    }
}

} // namespace arscity::simulation
