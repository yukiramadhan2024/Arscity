#include "core/simulation/PedestrianKernel.hpp"
#include "core/simulation/TrafficKernel.hpp"

namespace arscity::simulation {

using namespace arscity::math;

void PedestrianKernel::resetWorldData() noexcept {
    walkableEdgeCount = 0;
    exclSegCount = 0;
    exclNodeCount = 0;
    buildingCount = 0;
    plazaCount = 0;
    agentCount = 0;
    umbrellaCount = 0;
    simTime = 0.0f;
}

int32_t PedestrianKernel::addWalkableEdge(
    int32_t isPedestrianOnly,
    float width,
    float sidewalkWidth,
    float curbHeight,
    float length,
    const Vec3& p0,
    const Vec3& p1,
    const Vec3& p2,
    const Vec3& p3
) noexcept {
    if (walkableEdgeCount >= MAX_WALKABLE_EDGES) return -1;
    if (length < 12.0f) return -1;
    if (!isPedestrianOnly && sidewalkWidth < 1.0f) return -1;
    const int32_t idx = walkableEdgeCount++;
    WalkableEdge& e = walkableEdges[idx];
    e.isPedestrianOnly = isPedestrianOnly;
    e.width = width;
    e.sidewalkWidth = sidewalkWidth;
    e.curbHeight = curbHeight;
    e.length = length;
    e.cp[0] = p0;
    e.cp[1] = p1;
    e.cp[2] = p2;
    e.cp[3] = p3;
    return idx;
}

void PedestrianKernel::addExclusionSegment(float ax, float az, float bx, float bz, float halfWidth) noexcept {
    if (exclSegCount >= MAX_EXCLUSION_SEGMENTS) return;
    exclSegs[exclSegCount++] = {ax, az, bx, bz, halfWidth};
}

void PedestrianKernel::addExclusionNode(float x, float z, float maxHalfWidth) noexcept {
    if (exclNodeCount >= MAX_EXCLUSION_NODES) return;
    exclNodes[exclNodeCount++] = {x, z, maxHalfWidth};
}

void PedestrianKernel::addBuildingOBB(float x, float z, float rotationY, float width, float length) noexcept {
    if (buildingCount >= MAX_BUILDING_OBBS) return;
    buildings[buildingCount++] = {
        x, z,
        cosf_det(-rotationY),
        sinf_det(-rotationY),
        (width > 0.5f ? width : 8.0f) * 0.5f,
        (length > 0.5f ? length : 8.0f) * 0.5f
    };
}

void PedestrianKernel::addPlazaZone(
    float ox, float oy, float oz,
    float axX, float axZ,
    float azX, float azZ,
    float spanX, float spanZ,
    float rotationY
) noexcept {
    if (plazaCount >= MAX_PLAZAS) return;
    plazas[plazaCount++] = {
        {ox, oy, oz},
        {axX, 0.0f, axZ},
        {azX, 0.0f, azZ},
        spanX, spanZ, rotationY
    };
}

bool PedestrianKernel::isPointOnRoadOrIntersection(float x, float z) const noexcept {
    for (int32_t i = 0; i < exclNodeCount; ++i) {
        const ExclusionNode2D& n = exclNodes[i];
        const float clearR = n.maxHalfWidth + INTERSECTION_CLEARANCE_M;
        const float dx = x - n.x;
        const float dz = z - n.z;
        if (dx * dx + dz * dz <= clearR * clearR) return true;
    }
    for (int32_t i = 0; i < exclSegCount; ++i) {
        const ExclusionSegment2D& s = exclSegs[i];
        const float d = pointToSegmentDist2D(x, z, s.ax, s.az, s.bx, s.bz);
        if (d < s.halfWidth + MIN_ROAD_EDGE_MARGIN_M) return true;
    }
    return false;
}

float PedestrianKernel::getMinMarginOutsideAsphalt(float x, float z) const noexcept {
    float minM = 1e9f;
    for (int32_t i = 0; i < exclSegCount; ++i) {
        const ExclusionSegment2D& s = exclSegs[i];
        const float m = pointToSegmentDist2D(x, z, s.ax, s.az, s.bx, s.bz) - s.halfWidth;
        if (m < minM) minM = m;
    }
    return minM;
}

bool PedestrianKernel::isPointInsideBuildingWall(float x, float z, float margin) const noexcept {
    for (int32_t i = 0; i < buildingCount; ++i) {
        const BuildingOBB& b = buildings[i];
        const float dx = x - b.x;
        const float dz = z - b.z;
        const float lx = dx * b.cosNegRot - dz * b.sinNegRot;
        const float lz = dx * b.sinNegRot + dz * b.cosNegRot;
        if (absf(lx) < (b.halfW + margin) && absf(lz) < (b.halfL + margin)) {
            return true;
        }
    }
    return false;
}

float PedestrianKernel::sampleSidewalkY(
    float x,
    float z,
    float fallbackY,
    float curbOffset,
    const terrain::TerrainKernel* terrain
) const noexcept {
    const bool hasTerr = (terrain && terrain->hasHeightfield);
    const float rawY = hasTerr ? terrain->getHeightAt(x, z) : fallbackY;
    const float base = maxf(rawY, fallbackY);
    if (curbOffset <= 0.08f) {
        return maxf(0.0f, base) + curbOffset;
    }
    const float curbStep = maxf(0.10f, curbOffset - 0.06f);
    if (hasTerr && rawY < -0.35f) {
        return maxf(0.28f, fallbackY) + 0.10f + curbStep;
    }
    return base + 0.10f + curbStep;
}

float PedestrianKernel::computeSidewalkLateralOffset(const WalkableEdge& edge, float seedVal) const noexcept {
    if (edge.isPedestrianOnly) {
        const float halfWalk = maxf(0.5f, edge.width * 0.35f);
        return (seedVal - 0.5f) * 2.0f * halfWalk;
    }
    const float halfRoadW = edge.width * 0.5f;
    const float minOff = halfRoadW + SIDEWALK_MIN_OFFSET_M;
    const float maxOff = halfRoadW + minf(SIDEWALK_MAX_OFFSET_M, maxf(1.25f, edge.sidewalkWidth - 0.15f));
    return lerpf(minOff, maxOff, clampf(seedVal, 0.0f, 1.0f));
}

void PedestrianKernel::placeOnSidewalk(int32_t idx, const terrain::TerrainKernel* terrain) noexcept {
    const int32_t eIdx = agentEdgeIdx[idx];
    if (eIdx < 0 || eIdx >= walkableEdgeCount) return;
    const WalkableEdge& edge = walkableEdges[eIdx];
    const float t = clampf(agentT[idx], 0.02f, 0.98f);
    const float dt = minf(0.02f, 1.0f / maxf(edge.length, 2.0f));
    const Vec3 pCenter = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], t);
    const Vec3 pBack   = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], maxf(0.0f, t - dt));
    const Vec3 pAhead  = sampleCubicBezier(edge.cp[0], edge.cp[1], edge.cp[2], edge.cp[3], minf(1.0f, t + dt));

    const float tx = pAhead.x - pBack.x;
    const float tz = pAhead.z - pBack.z;
    const float len = hypot2f(tx, tz);
    const float dirX = len > 1e-6f ? (tx / len) : 0.0f;
    const float dirZ = len > 1e-6f ? (tz / len) : 1.0f;
    const float normX = -dirZ;
    const float normZ = dirX;

    const float wx = pCenter.x + normX * static_cast<float>(agentSide[idx]) * agentLateralOffset[idx];
    const float wz = pCenter.z + normZ * static_cast<float>(agentSide[idx]) * agentLateralOffset[idx];
    const float curbOffset = edge.isPedestrianOnly ? 0.06f : maxf(0.16f, edge.curbHeight);
    const float wy = sampleSidewalkY(wx, wz, pCenter.y, curbOffset, terrain);

    agentPosX[idx] = wx;
    agentPosY[idx] = wy;
    agentPosZ[idx] = wz;
    agentYaw[idx] = atan2f_det(dirX * static_cast<float>(agentDir[idx]), dirZ * static_cast<float>(agentDir[idx]));
}

int32_t PedestrianKernel::rebuildAgents(
    int32_t targetCount,
    const terrain::TerrainKernel* terrain,
    bool umbrellasActive
) noexcept {
    agentCount = 0;
    umbrellaCount = 0;
    if ((walkableEdgeCount == 0 && plazaCount == 0) || targetCount <= 0) {
        return 0;
    }

    const int32_t clampedTarget = mini(MAX_PEDESTRIANS, targetCount);
    const int32_t plazaShare = (plazaCount > 0)
        ? mini(static_cast<int32_t>(static_cast<float>(clampedTarget) * 0.22f), plazaCount * 4)
        : 0;
    const int32_t sidewalkShare = (walkableEdgeCount > 0) ? (clampedTarget - plazaShare) : 0;
    const int32_t actualPlazaCount = (walkableEdgeCount > 0) ? plazaShare : mini(clampedTarget, plazaCount * 6);

    // 1. Sidewalk Strollers
    for (int32_t i = 0; i < sidewalkShare && agentCount < MAX_PEDESTRIANS; ++i) {
        const int32_t eIdx = i % walkableEdgeCount;
        const WalkableEdge& edge = walkableEdges[eIdx];
        const int32_t initSide = (i % 2 == 0) ? 1 : -1;
        const float latOff = computeSidewalkLateralOffset(edge, seededHashPed(static_cast<float>(i * 11 + 3)));
        const float baseSpd = 0.90f + seededHashPed(static_cast<float>(i * 5 + 1)) * 0.50f;
        const bool startIdle = seededHashPed(static_cast<float>(i * 41 + 9)) < 0.15f;

        const int32_t slot = agentCount;
        agentId[slot] = slot + 1;
        agentZoneKind[slot] = 0;
        agentEdgeIdx[slot] = eIdx;
        agentPlazaIdx[slot] = -1;
        agentSide[slot] = initSide;
        agentDir[slot] = (i % 3 == 0) ? -1 : 1;
        agentBaseSpeed[slot] = baseSpd;
        agentCurSpeed[slot] = startIdle ? 0.0f : baseSpd;
        agentHeightScale[slot] = 0.94f + seededHashPed(static_cast<float>(i * 29 + 5)) * 0.11f;
        agentLateralOffset[slot] = latOff;
        agentWalkPhase[slot] = seededHashPed(static_cast<float>(i * 13 + 7)) * TWO_PI;
        agentPauseTimer[slot] = startIdle ? (3.5f + seededHashPed(static_cast<float>(i * 31 + 2)) * 3.5f) : 0.0f;
        agentNextPauseTimer[slot] = 6.0f + seededHashPed(static_cast<float>(i * 37 + 11)) * 14.0f;
        agentHasUmbrella[slot] = seededHashPed(static_cast<float>(i * 43 + 19)) < 0.68f ? 1 : 0;
        agentGathering[slot] = 0;
        agentWaitingSignal[slot] = 0;
        agentShirtColorIdx[slot] = i % 7;
        agentPantsColorIdx[slot] = i % 3;
        agentUmbrellaColorIdx[slot] = i % 6;

        bool foundSafe = false;
        const float baseT = 0.14f + seededHashPed(static_cast<float>(i * 7 + 13)) * 0.72f;
        for (int32_t attempt = 0; attempt < 16; ++attempt) {
            agentSide[slot] = (attempt % 2 == 0) ? initSide : -initSide;
            const float shift = static_cast<float>(attempt / 2) * 0.11f;
            float tVal = baseT + shift;
            while (tVal >= 0.76f) tVal -= 0.76f;
            agentT[slot] = 0.12f + tVal;
            placeOnSidewalk(slot, terrain);

            if (!isPointOnRoadOrIntersection(agentPosX[slot], agentPosZ[slot]) &&
                !isPointInsideBuildingWall(agentPosX[slot], agentPosZ[slot], 0.35f)) {
                foundSafe = true;
                break;
            }
        }
        if (foundSafe) {
            agentCount++;
        }
    }

    // 2. Plaza Visitors (strictly outside walls & vehicular asphalt)
    for (int32_t i = 0; i < actualPlazaCount && agentCount < MAX_PEDESTRIANS; ++i) {
        const int32_t pIdx = i % plazaCount;
        const PlazaZone& pl = plazas[pIdx];
        float chosenPhase = seededHashPed(static_cast<float>(i * 23 + 41)) * TWO_PI;
        float wx = 0.0f, wz = 0.0f;
        bool foundSafe = false;

        for (int32_t attempt = 0; attempt < 8; ++attempt) {
            const float candPhase = chosenPhase + static_cast<float>(attempt) * (PI * 0.25f);
            const float cx = pl.origin.x + pl.axisX.x * cosf_det(candPhase) * pl.spanX + pl.axisZ.x * sinf_det(candPhase) * pl.spanZ;
            const float cz = pl.origin.z + pl.axisX.z * cosf_det(candPhase) * pl.spanX + pl.axisZ.z * sinf_det(candPhase) * pl.spanZ;
            if (!isPointInsideBuildingWall(cx, cz, 0.45f) && !isPointOnRoadOrIntersection(cx, cz)) {
                wx = cx;
                wz = cz;
                chosenPhase = candPhase;
                foundSafe = true;
                break;
            }
        }
        if (!foundSafe) continue;

        const int32_t slot = agentCount++;
        const float baseSpd = 0.90f + seededHashPed(static_cast<float>(i * 17 + 9)) * 0.35f;
        const bool startIdle = seededHashPed(static_cast<float>(i * 19 + 4)) < 0.25f;

        agentId[slot] = slot + 1;
        agentZoneKind[slot] = 1;
        agentEdgeIdx[slot] = -1;
        agentPlazaIdx[slot] = pIdx;
        agentSide[slot] = 1;
        agentT[slot] = chosenPhase / TWO_PI;
        agentDir[slot] = (i % 2 == 0) ? 1 : -1;
        agentBaseSpeed[slot] = baseSpd;
        agentCurSpeed[slot] = startIdle ? 0.0f : baseSpd;
        agentHeightScale[slot] = 0.94f + seededHashPed(static_cast<float>((sidewalkShare + i) * 31 + 3)) * 0.11f;
        agentLateralOffset[slot] = 0.0f;
        agentPosX[slot] = wx;
        agentPosY[slot] = sampleSidewalkY(wx, wz, pl.origin.y, 0.06f, terrain);
        agentPosZ[slot] = wz;
        agentYaw[slot] = pl.rotationY + HALF_PI;
        agentWalkPhase[slot] = chosenPhase;
        agentPauseTimer[slot] = startIdle ? (3.5f + seededHashPed(static_cast<float>(i * 29 + 4)) * 3.0f) : 0.0f;
        agentNextPauseTimer[slot] = 5.0f + seededHashPed(static_cast<float>(i * 41 + 7)) * 10.0f;
        agentHasUmbrella[slot] = seededHashPed(static_cast<float>((sidewalkShare + i) * 47 + 13)) < 0.68f ? 1 : 0;
        agentGathering[slot] = (startIdle && timeOfDay >= 11.0f && timeOfDay <= 20.5f) ? 1 : 0;
        agentWaitingSignal[slot] = 0;
        agentShirtColorIdx[slot] = (sidewalkShare + i) % 7;
        agentPantsColorIdx[slot] = (sidewalkShare + i) % 3;
        agentUmbrellaColorIdx[slot] = (sidewalkShare + i) % 6;
    }

    writeArticulatedMatrices(umbrellasActive);
    return agentCount;
}

void PedestrianKernel::step(
    float deltaTime,
    const terrain::TerrainKernel* terrain,
    bool umbrellasActive,
    const TrafficKernel* traffic
) noexcept {
    if (agentCount == 0) return;
    const float dt = clampf(deltaTime, 0.0f, 0.08f);
    if (dt <= 0.0f) return;

    simTime += dt;
    signalClock += dt;

    const bool isPlazaSocialHours = (timeOfDay >= 11.0f && timeOfDay <= 20.5f);
    const bool checkZebraSignals = (traffic != nullptr) && (traffic->signalsEnabled != 0) && (traffic->nodeCount > 0);
    constexpr float CROSSWALK_RADIUS_SQ = 11.5f * 11.5f;

    for (int32_t i = 0; i < agentCount; ++i) {
        agentWaitingSignal[i] = 0;

        // Synchronized APILL Zebra Cross phase obedience in C++20/WASM (ABI 560)
        if (checkZebraSignals && agentZoneKind[i] == 0) {
            const float wx = sinf_det(agentYaw[i]);
            const float wz = cosf_det(agentYaw[i]);
            const bool walkIsEW = absf(wx) >= absf(wz);
            bool blockedBySignal = false;
            for (int32_t n = 0; n < traffic->nodeCount; ++n) {
                if (!traffic->isSignalizedIntersectionNode(n)) continue;
                const float dx = agentPosX[i] - traffic->nodes[n].pos.x;
                const float dz = agentPosZ[i] - traffic->nodes[n].pos.z;
                if (dx * dx + dz * dz <= CROSSWALK_RADIUS_SQ) {
                    const uint8_t phase = traffic->evaluateNodeSignalPhase(n);
                    const bool allowed = walkIsEW
                        ? (phase == APILL_EW_GREEN)
                        : (phase == APILL_NS_GREEN);
                    if (!allowed) {
                        blockedBySignal = true;
                    }
                    break;
                }
            }
            if (blockedBySignal) {
                agentWaitingSignal[i] = 1;
                agentCurSpeed[i] = 0.0f;
                agentGathering[i] = 0;
                continue;
            }
        }
        if (agentPauseTimer[i] > 0.0f) {
            agentPauseTimer[i] = maxf(0.0f, agentPauseTimer[i] - dt);
            agentCurSpeed[i] = dampf(agentCurSpeed[i], 0.0f, 10.0f, dt);
            if (agentCurSpeed[i] < 0.02f) agentCurSpeed[i] = 0.0f;
            agentGathering[i] = (agentZoneKind[i] == 1 && isPlazaSocialHours) ? 1 : 0;
            if (agentPauseTimer[i] <= 0.0f) {
                agentGathering[i] = 0;
                agentNextPauseTimer[i] = 10.0f + seededHashPed(static_cast<float>(agentId[i] * 17) + simTime) * 16.0f;
            }
            continue;
        } else {
            agentGathering[i] = 0;
            agentNextPauseTimer[i] -= dt;
            if (agentNextPauseTimer[i] <= 0.0f) {
                const float prob = (agentZoneKind[i] == 1 && isPlazaSocialHours) ? 0.38f : (agentZoneKind[i] == 1 ? 0.28f : 0.15f);
                if (seededHashPed(static_cast<float>(agentId[i] * 23) + floorf_fast(simTime)) < prob) {
                    agentPauseTimer[i] = 3.0f + seededHashPed(static_cast<float>(agentId[i] * 31) + floorf_fast(simTime * 2.0f)) * 3.5f;
                    agentCurSpeed[i] = 0.0f;
                    agentGathering[i] = (agentZoneKind[i] == 1 && isPlazaSocialHours) ? 1 : 0;
                    continue;
                }
                agentNextPauseTimer[i] = 8.0f + seededHashPed(static_cast<float>(agentId[i] * 13) + simTime) * 12.0f;
            }
            agentCurSpeed[i] = dampf(agentCurSpeed[i], agentBaseSpeed[i], 8.0f, dt);
        }

        if (agentCurSpeed[i] > 0.05f) {
            agentWalkPhase[i] += dt * agentCurSpeed[i] * 4.8f;
        }

        if (agentZoneKind[i] == 1) {
            const int32_t pIdx = agentPlazaIdx[i];
            if (pIdx < 0 || pIdx >= plazaCount) continue;
            const PlazaZone& pl = plazas[pIdx];
            const float angVel = (agentCurSpeed[i] / maxf(1.5f, pl.spanX)) * static_cast<float>(agentDir[i]);
            float nextT = agentT[i] + (angVel * dt) / TWO_PI;
            nextT = nextT - floorf_fast(nextT);
            const float ang = nextT * TWO_PI;
            const float nx = pl.origin.x + pl.axisX.x * cosf_det(ang) * pl.spanX + pl.axisZ.x * sinf_det(ang) * pl.spanZ;
            const float nz = pl.origin.z + pl.axisX.z * cosf_det(ang) * pl.spanX + pl.axisZ.z * sinf_det(ang) * pl.spanZ;

            if (!isPointInsideBuildingWall(nx, nz, 0.45f) && !isPointOnRoadOrIntersection(nx, nz)) {
                const float dx = nx - agentPosX[i];
                const float dz = nz - agentPosZ[i];
                agentT[i] = nextT;
                agentPosX[i] = nx;
                agentPosY[i] = sampleSidewalkY(nx, nz, pl.origin.y, 0.06f, terrain);
                agentPosZ[i] = nz;
                if (dx * dx + dz * dz > 1e-6f) {
                    agentYaw[i] = atan2f_det(dx, dz);
                }
            } else {
                agentDir[i] = -agentDir[i];
            }
            continue;
        }

        // Strict Sidewalk Corridor Movement
        const int32_t eIdx = agentEdgeIdx[i];
        if (eIdx < 0 || eIdx >= walkableEdgeCount) continue;
        const WalkableEdge& edge = walkableEdges[eIdx];

        const float prevX = agentPosX[i];
        const float prevY = agentPosY[i];
        const float prevZ = agentPosZ[i];
        const float prevYaw = agentYaw[i];
        const float prevT = agentT[i];

        const float deltaT = (agentCurSpeed[i] * dt) / maxf(edge.length, 1.0f);
        const float candT = agentT[i] + deltaT * static_cast<float>(agentDir[i]);

        if (candT >= 0.94f || candT <= 0.06f) {
            agentDir[i] = -agentDir[i];
            agentT[i] = clampf(candT, 0.06f, 0.94f);
            placeOnSidewalk(i, terrain);
            if (isPointOnRoadOrIntersection(agentPosX[i], agentPosZ[i]) ||
                isPointInsideBuildingWall(agentPosX[i], agentPosZ[i], 0.25f)) {
                agentT[i] = prevT;
                agentPosX[i] = prevX;
                agentPosY[i] = prevY;
                agentPosZ[i] = prevZ;
                agentYaw[i] = prevYaw + PI;
            }
        } else {
            agentT[i] = candT;
            placeOnSidewalk(i, terrain);
            if (isPointOnRoadOrIntersection(agentPosX[i], agentPosZ[i]) ||
                isPointInsideBuildingWall(agentPosX[i], agentPosZ[i], 0.25f)) {
                agentDir[i] = -agentDir[i];
                agentT[i] = prevT;
                agentPosX[i] = prevX;
                agentPosY[i] = prevY;
                agentPosZ[i] = prevZ;
                placeOnSidewalk(i, terrain);
            }
        }
    }

    writeArticulatedMatrices(umbrellasActive);
}

void PedestrianKernel::writeArticulatedMatrices(bool umbrellasActive) noexcept {
    umbrellaCount = 0;

    for (int32_t i = 0; i < agentCount; ++i) {
        const float s = agentHeightScale[i];
        const Vec3 scaleVec{s, s, s};
        const bool isWalking = agentCurSpeed[i] > 0.1f;
        const float walkBlend = isWalking ? clampf(agentCurSpeed[i] / maxf(0.5f, agentBaseSpeed[i]), 0.0f, 1.0f) : 0.0f;
        const float p = agentWalkPhase[i];
        const float idF = static_cast<float>(agentId[i]);

        const Quat rootQuat = Quat::fromEulerYXZ(0.0f, agentYaw[i], 0.0f);

        // 1. Hip Center & Torso+Head
        const bool isGathering = !isWalking && agentGathering[i] != 0;
        const float hipLift = isWalking
            ? (HIP_HEIGHT_M + absf(sinf_det(p)) * 0.032f * walkBlend)
            : isGathering
                ? (HIP_HEIGHT_M - 0.08f + sinf_det(simTime * 1.6f + idF) * 0.005f)
                : (HIP_HEIGHT_M + sinf_det(simTime * 1.8f + idF * 1.3f) * 0.006f);
        const Vec3 hipPos{agentPosX[i], agentPosY[i] + hipLift * s, agentPosZ[i]};

        const float torsoPitch = isWalking ? (0.06f * walkBlend) : (isGathering ? 0.08f : 0.015f);
        const float torsoTwist = isWalking
            ? (sinf_det(p) * 0.08f * walkBlend)
            : (sinf_det(simTime * 0.65f + idF * 1.7f) * 0.24f);

        const Quat torsoQuat = rootQuat * Quat::fromEulerYXZ(torsoPitch, torsoTwist, 0.0f);
        writeComposeMat4(&torsoHeadMatrices[i * 16], hipPos, torsoQuat, scaleVec);

        // 2. 2-Joint Legs (Hip Swing + Real Backward Knee Flexion)
        float leftHipAng, leftKneeBend, rightHipAng, rightKneeBend, stanceSplay;
        if (isWalking) {
            leftHipAng    = sinf_det(p) * 0.52f * walkBlend;
            leftKneeBend  = maxf(0.0f, -cosf_det(p)) * 0.65f * walkBlend;
            rightHipAng   = sinf_det(p + PI) * 0.52f * walkBlend;
            rightKneeBend = maxf(0.0f, -cosf_det(p + PI)) * 0.65f * walkBlend;
            stanceSplay   = 0.0f;
        } else if (isGathering) {
            leftHipAng    = -0.32f;
            leftKneeBend  = 0.48f;
            rightHipAng   = -0.26f;
            rightKneeBend = 0.42f;
            stanceSplay   = 0.045f;
        } else {
            leftHipAng    = 0.035f;
            leftKneeBend  = 0.025f;
            rightHipAng   = -0.035f;
            rightKneeBend = 0.025f;
            stanceSplay   = 0.032f;
        }

        // Left Thigh & Calf
        const Vec3 lHipSocket = hipPos + rootQuat.rotate({0.095f * s, 0.0f, 0.0f});
        const Quat lThighQ = rootQuat * Quat::fromEulerXYZ(leftHipAng, 0.0f, stanceSplay);
        writeComposeMat4(&leftThighMatrices[i * 16], lHipSocket, lThighQ, scaleVec);

        const Vec3 lKneePos = lHipSocket + lThighQ.rotate({0.0f, -THIGH_LENGTH_M * s, 0.0f});
        const Quat lCalfQ = rootQuat * Quat::fromEulerXYZ(leftHipAng + leftKneeBend, 0.0f, stanceSplay * 0.5f);
        writeComposeMat4(&leftCalfMatrices[i * 16], lKneePos, lCalfQ, scaleVec);

        // Right Thigh & Calf
        const Vec3 rHipSocket = hipPos + rootQuat.rotate({-0.095f * s, 0.0f, 0.0f});
        const Quat rThighQ = rootQuat * Quat::fromEulerXYZ(rightHipAng, 0.0f, -stanceSplay);
        writeComposeMat4(&rightThighMatrices[i * 16], rHipSocket, rThighQ, scaleVec);

        const Vec3 rKneePos = rHipSocket + rThighQ.rotate({0.0f, -THIGH_LENGTH_M * s, 0.0f});
        const Quat rCalfQ = rootQuat * Quat::fromEulerXYZ(rightHipAng + rightKneeBend, 0.0f, -stanceSplay * 0.5f);
        writeComposeMat4(&rightCalfMatrices[i * 16], rKneePos, rCalfQ, scaleVec);

        // 3. Left & Right Arms (counter-phase swing, open shoulders, relaxed forward elbow in armGeo)
        const float lArmSwing = isWalking ? (-sinf_det(p) * 0.42f * walkBlend) : (sinf_det(simTime * 1.8f + idF) * 0.035f);
        const float rArmSwing = isWalking ? (-sinf_det(p + PI) * 0.42f * walkBlend) : (-sinf_det(simTime * 1.8f + idF) * 0.035f);

        const Vec3 lShoulder = hipPos + torsoQuat.rotate({0.178f * s, 0.472f * s, 0.0f});
        const Quat lArmQ = torsoQuat * Quat::fromEulerXYZ(lArmSwing, 0.0f, 0.055f);
        writeComposeMat4(&leftArmMatrices[i * 16], lShoulder, lArmQ, scaleVec);

        const Vec3 rShoulder = hipPos + torsoQuat.rotate({-0.178f * s, 0.472f * s, 0.0f});
        const Quat rArmQ = torsoQuat * Quat::fromEulerXYZ(rArmSwing, 0.0f, -0.055f);
        writeComposeMat4(&rightArmMatrices[i * 16], rShoulder, rArmQ, scaleVec);

        // 4. Rain Umbrella
        if (umbrellasActive && agentHasUmbrella[i]) {
            writeComposeMat4(&umbrellaMatrices[umbrellaCount * 16], hipPos, torsoQuat, scaleVec);
            umbrellaColorIndices[umbrellaCount] = agentUmbrellaColorIdx[i];
            umbrellaCount++;
        }
    }
}

} // namespace arscity::simulation
