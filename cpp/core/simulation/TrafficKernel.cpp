#include "core/simulation/TrafficKernel.hpp"

namespace arscity::simulation {

using namespace arscity::math;

namespace {

// 35% MPV (1), 30% Hatchback (0), 25% Sedan (2), 10% Shuttle (3)
constexpr int32_t FLEET_SLOTS[20] = {
    1, 0, 2, 1, 0,
    2, 1, 0, 3, 2,
    1, 0, 1, 2, 0,
    1, 2, 0, 1, 3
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

} // namespace

void TrafficKernel::resetRoadNetwork() noexcept {
    nodeCount = 0;
    edgeCount = 0;
    agentCount = 0;
    simTick = 0;
    signalClock = 0.0f;
    hasPlayerObstacle = 0;
    playerObsX = 0.0f;
    playerObsY = 0.0f;
    playerObsZ = 0.0f;
    for (int32_t n = 0; n < MAX_ROAD_NODES; ++n) {
        nodeSignalPhase[n] = 0;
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

    if (startNodeIdx >= 0 && startNodeIdx < nodeCount && nodes[startNodeIdx].degree < MAX_NODE_DEGREE) {
        nodes[startNodeIdx].connectedEdgeIndices[nodes[startNodeIdx].degree++] = idx;
    }
    if (endNodeIdx >= 0 && endNodeIdx < nodeCount && nodes[endNodeIdx].degree < MAX_NODE_DEGREE) {
        nodes[endNodeIdx].connectedEdgeIndices[nodes[endNodeIdx].degree++] = idx;
    }
    return idx;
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

float TrafficKernel::computeLaneOffset(const TrafficRoadEdge& edge) const noexcept {
    return maxf(1.35f, minf(edge.width * 0.25f, 2.45f));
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
    const float wy = sampleSurfaceY(wx, wz, pCenter.y, terrain);
    outPos = {wx, wy, wz};
}

void TrafficKernel::applyAxleAlignedPose(
    int32_t idx,
    float cx,
    float cz,
    float dirX,
    float dirZ,
    float fallbackY,
    const terrain::TerrainKernel* terrain
) noexcept {
    const int32_t kind = clampf(static_cast<float>(agentKind[idx]), 0.0f, 3.0f);
    const float halfWb = ARCHETYPE_DIMS[kind].wheelbase * 0.5f;

    const float fx = cx + dirX * halfWb;
    const float fz = cz + dirZ * halfWb;
    const float rx = cx - dirX * halfWb;
    const float rz = cz - dirZ * halfWb;

    const float yFront = sampleSurfaceY(fx, fz, fallbackY, terrain);
    const float yRear  = sampleSurfaceY(rx, rz, fallbackY, terrain);
    const float wy = (yFront + yRear) * 0.5f;

    const Vec3 fwd3D = Vec3(fx - rx, yFront - yRear, fz - rz).normalized({dirX, 0.0f, dirZ});
    const Vec3 worldUp{0.0f, 1.0f, 0.0f};
    const Vec3 right3D = Vec3::cross(worldUp, fwd3D).normalized({1.0f, 0.0f, 0.0f});
    const Vec3 up3D = Vec3::cross(fwd3D, right3D).normalized({0.0f, 1.0f, 0.0f});

    agentPosX[idx] = cx;
    agentPosY[idx] = wy;
    agentPosZ[idx] = cz;
    agentQuat[idx] = Quat::fromBasis(right3D, up3D, fwd3D).normalized();
    agentYaw[idx] = atan2f_det(dirX, dirZ);
    agentPitch[idx] = asinf_det(clampf(fwd3D.y, -0.5f, 0.5f));
}

void TrafficKernel::placeAgentOnEdge(int32_t idx, const terrain::TerrainKernel* terrain) noexcept {
    const int32_t eIdx = agentEdgeIdx[idx];
    if (eIdx < 0 || eIdx >= edgeCount) return;
    const TrafficRoadEdge& edge = edges[eIdx];
    Vec3 pos;
    float dirX = 0.0f, dirZ = 1.0f;
    computeEdgeWorldPos(edge, agentT[idx], agentDir[idx], agentLaneOffset[idx], terrain, pos, dirX, dirZ);
    applyAxleAlignedPose(idx, pos.x, pos.z, dirX, dirZ, pos.y - 0.06f, terrain);
}

void TrafficKernel::rebuildSpatialIndex() noexcept {
    spatialGrid.clear(10.0f);
    for (int32_t i = 0; i < agentCount; ++i) {
        spatialGrid.insert(i, agentPosX[i], agentPosZ[i]);
    }
}

bool TrafficKernel::isPositionClear(const Vec3& pos, float minClearM, int32_t excludeIdx, float nodeClearM) const noexcept {
    const float minSq = minClearM * minClearM;
    bool clear = true;
    spatialGrid.queryRadius(pos.x, pos.z, minClearM + 1.0f, [&](int32_t otherIdx) -> bool {
        if (otherIdx == excludeIdx) return true;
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
                const float dx = pos.x - nodes[n].pos.x;
                const float dz = pos.z - nodes[n].pos.z;
                if (dx * dx + dz * dz < nSq) return false;
            }
        }
    }
    return true;
}

bool TrafficKernel::wouldMoveClipAny(int32_t idx, const Vec3& candPos) const noexcept {
    const float barrierSq = COMMIT_BARRIER_M * COMMIT_BARRIER_M;
    const Vec3 curPos{agentPosX[idx], agentPosY[idx], agentPosZ[idx]};
    bool clips = false;

    spatialGrid.queryRadius(candPos.x, candPos.z, COMMIT_BARRIER_M + 1.5f, [&](int32_t otherIdx) -> bool {
        if (otherIdx == idx) return true;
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
    if (!clips && hasPlayerObstacle != 0) {
        const Vec3 pPos{playerObsX, playerObsY, playerObsZ};
        const float barrierObsSq = (COMMIT_BARRIER_M + 0.5f) * (COMMIT_BARRIER_M + 0.5f);
        const float nextDistSq = Vec3::distSq(candPos, pPos);
        if (nextDistSq < barrierObsSq) {
            const float curDistSq = Vec3::distSq(curPos, pPos);
            if (nextDistSq <= curDistSq + 1e-4f) {
                clips = true;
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
        agentPitch[idx] = agentPitch[last];
        agentQuat[idx] = agentQuat[last];
        agentBraking[idx] = agentBraking[last];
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
        int32_t chosenEdge = -1;
        float chosenT = 0.5f;
        int32_t chosenDir = 1;
        float chosenLane = 1.8f;

        for (int32_t attempt = 0; attempt < maxAttempts; ++attempt) {
            const int32_t eIdx = (i + attempt) % edgeCount;
            const TrafficRoadEdge& edge = edges[eIdx];
            const int32_t dir = ((i + attempt) % 2 == 0) ? 1 : -1;
            const float laneOff = computeLaneOffset(edge);
            const float safeMarginT = minf(0.32f, (STOP_LINE_OFFSET_M + 1.5f) / maxf(edge.length, 12.0f));
            const float spanT = maxf(0.12f, 1.0f - safeMarginT * 2.0f);
            const float t = safeMarginT + seededHash(static_cast<float>((i + 1) * 37 + attempt * 19 + 5)) * spanT;

            Vec3 candPos;
            float dx = 0.0f, dz = 1.0f;
            computeEdgeWorldPos(edge, t, dir, laneOff, terrain, candPos, dx, dz);
            if (isPositionClear(candPos, SPAWN_CLEARANCE_M, -1, STOP_LINE_OFFSET_M)) {
                chosenEdge = eIdx;
                chosenT = t;
                chosenDir = dir;
                chosenLane = laneOff;
                break;
            }
        }

        if (chosenEdge < 0) continue;

        const int32_t slot = agentCount++;
        int32_t kind = FLEET_SLOTS[slot % 20];
        if (kind == 3 && edges[chosenEdge].roadTypeCode == 3) {
            kind = 0; // Shuttles avoid narrow alleys
        }

        float maxSpd = 9.8f;
        if (kind == 0) maxSpd = 9.8f;
        else if (kind == 1) maxSpd = 9.4f;
        else if (kind == 2) maxSpd = 10.8f;
        else maxSpd = 7.4f;

        if (edges[chosenEdge].roadTypeCode == 3) maxSpd *= 0.62f;
        else if (edges[chosenEdge].roadTypeCode == 0) maxSpd *= 1.18f;

        agentId[slot] = slot + 1;
        agentKind[slot] = kind;
        agentEdgeIdx[slot] = chosenEdge;
        agentT[slot] = chosenT;
        agentDir[slot] = chosenDir;
        agentMaxSpeed[slot] = maxSpd;
        agentCurSpeed[slot] = maxSpd * 0.7f;
        agentLaneOffset[slot] = chosenLane;
        agentBraking[slot] = 0;
        agentStuckTimer[slot] = 0.0f;
        agentLockedNodeIdx[slot] = -1;
        agentTurning[slot] = 0;
        agentTurnProgress[slot] = 0.0f;
        agentTurnRadius[slot] = maxf(2.8f, chosenLane + 1.2f);
        agentColorIndex[slot] = (kind == 3) ? ((slot % 2 == 0) ? 0 : 6) : (slot % 8);

        placeAgentOnEdge(slot, terrain);
        spatialGrid.insert(slot, agentPosX[slot], agentPosZ[slot]);
    }

    writeOutputMatrices(false);
    return agentCount;
}

bool TrafficKernel::relocateDeadlocked(int32_t idx, const terrain::TerrainKernel* terrain) noexcept {
    if (edgeCount == 0) return false;
    releaseNodeLock(idx);

    const Vec3 oldPos{agentPosX[idx], agentPosY[idx], agentPosZ[idx]};
    int32_t bestEdge = -1;
    float bestT = 0.5f;
    int32_t bestDir = 1;
    float bestLane = agentLaneOffset[idx];
    float bestDistSq = -1.0f;

    const int32_t maxAttempts = mini(40, maxi(16, edgeCount * 4));
    for (int32_t attempt = 0; attempt < maxAttempts; ++attempt) {
        const int32_t eIdx = (idx + simTick + attempt) % edgeCount;
        const TrafficRoadEdge& edge = edges[eIdx];
        if (agentKind[idx] == 3 && edge.roadTypeCode == 3) continue;

        const int32_t dir = ((attempt + simTick) % 2 == 0) ? 1 : -1;
        const float laneOff = computeLaneOffset(edge);
        const float safeMarginT = minf(0.32f, (STOP_LINE_OFFSET_M + 2.0f) / maxf(edge.length, 12.0f));
        const float spanT = maxf(0.12f, 1.0f - safeMarginT * 2.0f);
        const float t = safeMarginT + seededHash(static_cast<float>((idx + 1) * 53 + simTick * 17 + attempt * 29)) * spanT;

        Vec3 candPos;
        float dx = 0.0f, dz = 1.0f;
        computeEdgeWorldPos(edge, t, dir, laneOff, terrain, candPos, dx, dz);
        if (isPositionClear(candPos, SPAWN_CLEARANCE_M, idx, STOP_LINE_OFFSET_M)) {
            const float dSq = Vec3::distSq(candPos, oldPos);
            if (dSq > bestDistSq) {
                bestDistSq = dSq;
                bestEdge = eIdx;
                bestT = t;
                bestDir = dir;
                bestLane = laneOff;
            }
        }
    }

    if (bestEdge < 0) return false;

    agentEdgeIdx[idx] = bestEdge;
    agentT[idx] = bestT;
    agentDir[idx] = bestDir;
    agentLaneOffset[idx] = bestLane;
    agentTurning[idx] = 0;
    agentStuckTimer[idx] = 0.0f;
    agentCurSpeed[idx] = agentMaxSpeed[idx] * 0.45f;
    agentBraking[idx] = 0;
    placeAgentOnEdge(idx, terrain);
    return true;
}

void TrafficKernel::step(float deltaTime, const terrain::TerrainKernel* terrain, bool buildHeadlightBeams) noexcept {
    if (edgeCount == 0 || agentCount == 0) return;
    const float dt = clampf(deltaTime, 0.0f, 0.08f);
    if (dt <= 0.0f) return;
    simTick++;
    signalClock += dt;

    // 0. Update intersection traffic signal phases (alternates every 6.0s per multi-way junction)
    for (int32_t n = 0; n < nodeCount; ++n) {
        if (nodes[n].degree >= 3) {
            const float phaseTime = signalClock + static_cast<float>(n % 4) * 1.5f;
            nodeSignalPhase[n] = static_cast<uint8_t>(static_cast<int32_t>(floorf_fast(phaseTime / 6.0f)) & 1);
        } else {
            nodeSignalPhase[n] = 0;
        }
    }

    // Daily activity schedule speed factor (morning/evening commute vs late night)
    float scheduleSpeedScale = 1.0f;
    if ((timeOfDay >= 7.0f && timeOfDay <= 9.0f) || (timeOfDay >= 16.5f && timeOfDay <= 19.0f)) {
        scheduleSpeedScale = 1.05f;
    } else if (timeOfDay >= 22.5f || timeOfDay < 5.0f) {
        scheduleSpeedScale = 0.78f;
    }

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

        // O(1) SpatialHash Global 3D Anti-Collision
        const Vec3 posA{agentPosX[i], agentPosY[i], agentPosZ[i]};
        const Vec3 fwdA{sinf_det(agentYaw[i]), 0.0f, cosf_det(agentYaw[i])};

        float speedLimit = agentMaxSpeed[i] * scheduleSpeedScale;
        bool hardHold = false;
        bool braking = false;

        spatialGrid.queryRadius(posA.x, posA.z, CONE_DETECT_M + 1.0f, [&](int32_t j) -> bool {
            if (j == i) return true;
            const Vec3 delta{agentPosX[j] - posA.x, agentPosY[j] - posA.y, agentPosZ[j] - posA.z};
            const float dist = delta.length();
            if (dist >= CONE_DETECT_M) return true;

            const float invD = dist > 1e-4f ? (1.0f / dist) : 0.0f;
            const float forwardDot = Vec3::dot(delta, fwdA) * invD;

            if (dist < HARD_SEPARATION_M) {
                if (forwardDot > 0.05f || (absf(forwardDot) <= 0.05f && agentId[i] > agentId[j])) {
                    hardHold = true;
                    speedLimit = 0.0f;
                    braking = true;
                    return false;
                }
            }
            if (forwardDot > 0.45f) {
                braking = true;
                if (dist <= STOP_DISTANCE_M) {
                    speedLimit = 0.0f;
                } else {
                    const float factor = (dist - STOP_DISTANCE_M) / (CONE_DETECT_M - STOP_DISTANCE_M);
                    speedLimit = minf(speedLimit, agentMaxSpeed[i] * factor);
                }
            }
            return true;
        });

        if (hasPlayerObstacle != 0 && !hardHold) {
            const Vec3 pDelta{playerObsX - posA.x, playerObsY - posA.y, playerObsZ - posA.z};
            const float pDist = pDelta.length();
            if (pDist < CONE_DETECT_M + 1.0f) {
                const float invD = pDist > 1e-4f ? (1.0f / pDist) : 0.0f;
                const float forwardDot = Vec3::dot(pDelta, fwdA) * invD;
                if (pDist < HARD_SEPARATION_M + 0.6f && forwardDot > 0.05f) {
                    hardHold = true;
                    speedLimit = 0.0f;
                    braking = true;
                } else if (forwardDot > 0.45f) {
                    braking = true;
                    if (pDist <= STOP_DISTANCE_M + 0.6f) {
                        speedLimit = 0.0f;
                    } else {
                        const float factor = (pDist - (STOP_DISTANCE_M + 0.6f)) / (CONE_DETECT_M - STOP_DISTANCE_M);
                        speedLimit = minf(speedLimit, agentMaxSpeed[i] * clampf(factor, 0.0f, 1.0f));
                    }
                }
            }
        }

        // Cul-de-sac smooth 180-deg turnaround
        if (agentTurning[i]) {
            if (hardHold || speedLimit <= 0.1f) {
                agentCurSpeed[i] = 0.0f;
                agentBraking[i] = 1;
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
                    agentStuckTimer[i] += dt;
                    if (agentStuckTimer[i] > DEADLOCK_TIMEOUT_S) relocateDeadlocked(i, terrain);
                    continue;
                }
                agentTurning[i] = 0;
                agentDir[i] = nextDir;
                agentT[i] = nextT;
                agentCurSpeed[i] = arcSpeed;
                agentStuckTimer[i] = 0.0f;
                placeAgentOnEdge(i, terrain);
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
                    agentStuckTimer[i] += dt;
                    if (agentStuckTimer[i] > DEADLOCK_TIMEOUT_S) relocateDeadlocked(i, terrain);
                    continue;
                }
                agentTurnProgress[i] = nextProg;
                agentCurSpeed[i] = arcSpeed;
                agentStuckTimer[i] = 0.0f;
                applyAxleAlignedPose(i, wx, wz, sinf_det(ang), -cosf_det(ang), agentTurnCenter[i].y, terrain);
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
            const float distToNode = hypot2f(posA.x - node.pos.x, posA.z - node.pos.z);

            if (distToNode <= STOP_LINE_OFFSET_M + 4.5f) {
                const int32_t curOwner = node.lockOwnerAgentIdx;
                bool redLightHold = false;
                if (signalsEnabled != 0 && node.degree >= 3 && curOwner != i && distToNode >= STOP_LINE_OFFSET_M - 0.5f) {
                    const bool approachIsEW = absf(fwdA.x) >= absf(fwdA.z);
                    const uint8_t phase = nodeSignalPhase[arrivalNodeIdx];
                    redLightHold = (phase == 0 && !approachIsEW) || (phase == 1 && approachIsEW);
                }

                bool otherInside = false;
                if (curOwner != i && !redLightHold) {
                    spatialGrid.queryRadius(node.pos.x, node.pos.z, INTERSECTION_LOCK_RADIUS_M, [&](int32_t j) -> bool {
                        if (j != i) {
                            otherInside = true;
                            return false;
                        }
                        return true;
                    });
                }

                if (redLightHold || (curOwner >= 0 && curOwner != i) || (curOwner != i && otherInside)) {
                    holdingAtRedSignal = redLightHold;
                    if (distToNode <= STOP_LINE_OFFSET_M + 0.6f) {
                        targetSpeed = 0.0f;
                        isBraking = true;
                    } else {
                        const float ramp = clampf((distToNode - STOP_LINE_OFFSET_M) / 4.5f, 0.0f, 1.0f);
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

        if (hardHold) {
            agentCurSpeed[i] = 0.0f;
            agentBraking[i] = 1;
        } else {
            agentBraking[i] = isBraking ? 1 : 0;
            const float accel = (targetSpeed < agentCurSpeed[i]) ? 18.0f : 5.2f;
            if (agentCurSpeed[i] < targetSpeed) {
                agentCurSpeed[i] = minf(targetSpeed, agentCurSpeed[i] + accel * dt);
            } else {
                agentCurSpeed[i] = maxf(targetSpeed, agentCurSpeed[i] - accel * dt);
            }
        }

        // 3. Deadlock Recovery (> 7.0s stationary outside active signal cycle)
        if (agentCurSpeed[i] < 0.05f) {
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
                    const float nextLane = computeLaneOffset(nextEdge);

                    Vec3 candPos;
                    float dx = 0.0f, dz = 1.0f;
                    computeEdgeWorldPos(nextEdge, entryT, nextDir, nextLane, terrain, candPos, dx, dz);
                    if (isPositionClear(candPos, 6.2f, i, 0.0f)) {
                        agentEdgeIdx[i] = nextEdgeIdx;
                        agentDir[i] = nextDir;
                        agentT[i] = entryT;
                        agentLaneOffset[i] = nextLane;
                        placeAgentOnEdge(i, terrain);
                        transitioned = true;
                        break;
                    }
                }
                if (!transitioned) {
                    agentCurSpeed[i] = 0.0f;
                    agentBraking[i] = 1;
                    agentStuckTimer[i] += dt;
                }
            } else {
                const Vec3 nodePos = (arrivalNodeIdx >= 0 && arrivalNodeIdx < nodeCount)
                    ? nodes[arrivalNodeIdx].pos
                    : sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], agentDir[i] == 1 ? 1.0f : 0.0f);
                agentTurning[i] = 1;
                agentTurnCenter[i] = nodePos;
                agentTurnRadius[i] = maxf(2.8f, agentLaneOffset[i]);
                agentTurnStartAng[i] = atan2f_det(posA.z - nodePos.z, posA.x - nodePos.x);
                agentTurnProgress[i] = 0.0f;
            }
        } else {
            Vec3 candPos;
            float dx = 0.0f, dz = 1.0f;
            computeEdgeWorldPos(edge, nextT, agentDir[i], agentLaneOffset[i], terrain, candPos, dx, dz);
            if (wouldMoveClipAny(i, candPos)) {
                agentCurSpeed[i] = 0.0f;
                agentBraking[i] = 1;
                agentStuckTimer[i] += dt;
            } else {
                agentT[i] = nextT;
                placeAgentOnEdge(i, terrain);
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
        const int32_t kind = clampf(static_cast<float>(agentKind[i]), 0.0f, 3.0f);
        const int32_t slot = archetypeCounts[kind]++;
        const Vec3 pos{agentPosX[i], agentPosY[i], agentPosZ[i]};
        const Quat& q = agentQuat[i];
        const VehicleArchetypeDim& dim = ARCHETYPE_DIMS[kind];

        writeComposeMat4(&bodyMatrices[kind][slot * 16], pos, q, unitScale);
        bodyColorIndices[kind][slot] = agentColorIndex[i];

        const Vec3 shadowScale{dim.width * 1.12f, 1.0f, dim.length * 1.08f};
        writeComposeMat4(&shadowMatrices[i * 16], pos, q, shadowScale);

        if (buildHeadlightBeams) {
            const Vec3 beamScale{dim.width / 1.76f, 1.0f, dim.length / 4.48f};
            writeComposeMat4(&beamMatrices[i * 16], pos, q, beamScale);
        }
    }
}

} // namespace arscity::simulation
