#include "core/transit/TransitGraphKernel.hpp"

namespace arscity::transit {

using namespace arscity::math;

void TransitGraphKernel::reset() noexcept {
    nodeCount = 0;
    adjEntryCount = 0;
    bldCount = 0;
    outPathLen = 0;
    outPathLengthM = 0.0f;
    outStopCount = 0;
    outRouteLengthM = 0.0f;
    outTransitCoveragePct = 0;
    outWalkabilityScore = 0;
    outAvgDistanceM = 0;
    for (int32_t i = 0; i < MAX_TRANSIT_NODES; ++i) {
        adjHead[i] = -1;
    }
}

int32_t TransitGraphKernel::addNode(float x, float y, float z) noexcept {
    if (nodeCount >= MAX_TRANSIT_NODES) return -1;
    const int32_t idx = nodeCount++;
    nodeX[idx] = x;
    nodeY[idx] = y;
    nodeZ[idx] = z;
    adjHead[idx] = -1;
    return idx;
}

int32_t TransitGraphKernel::addEdge(int32_t nodeA, int32_t nodeB, float lengthM, int32_t isPedestrian) noexcept {
    if (nodeA < 0 || nodeA >= nodeCount || nodeB < 0 || nodeB >= nodeCount) return -1;
    if (adjEntryCount + 2 > MAX_TRANSIT_EDGES * 2) return -1;
    const float dx = nodeX[nodeB] - nodeX[nodeA];
    const float dy = nodeY[nodeB] - nodeY[nodeA];
    const float dz = nodeZ[nodeB] - nodeZ[nodeA];
    const float w = lengthM > 1e-4f ? lengthM : sqrtf_fast(dx * dx + dy * dy + dz * dz);

    const int32_t e0 = adjEntryCount++;
    adjTo[e0] = nodeB;
    adjWeight[e0] = w;
    adjIsPedestrian[e0] = isPedestrian ? 1 : 0;
    adjNext[e0] = adjHead[nodeA];
    adjHead[nodeA] = e0;

    const int32_t e1 = adjEntryCount++;
    adjTo[e1] = nodeA;
    adjWeight[e1] = w;
    adjIsPedestrian[e1] = isPedestrian ? 1 : 0;
    adjNext[e1] = adjHead[nodeB];
    adjHead[nodeB] = e1;
    return e0;
}

int32_t TransitGraphKernel::addBuilding(float x, float z, int32_t isResidential) noexcept {
    if (bldCount >= MAX_TRANSIT_BLDS) return -1;
    const int32_t idx = bldCount++;
    bldX[idx] = x;
    bldZ[idx] = z;
    bldIsResidential[idx] = isResidential ? 1 : 0;
    outBldCovered[idx] = 0;
    return idx;
}

int32_t TransitGraphKernel::findShortestPathAStar(
    int32_t startIdx,
    int32_t goalIdx,
    int32_t excludePedestrian
) noexcept {
    outPathLen = 0;
    outPathLengthM = 0.0f;
    if (startIdx < 0 || startIdx >= nodeCount || goalIdx < 0 || goalIdx >= nodeCount) return 0;
    if (startIdx == goalIdx) {
        outPathNodes[0] = startIdx;
        outPathLen = 1;
        return 1;
    }

    for (int32_t i = 0; i < nodeCount; ++i) {
        gScore[i] = 1e24f;
        cameFrom[i] = -1;
        closedFlags[i] = 0;
    }

    const float gx = nodeX[goalIdx], gy = nodeY[goalIdx], gz = nodeZ[goalIdx];
    auto heuristic = [&](int32_t n) noexcept {
        const float dx = nodeX[n] - gx;
        const float dy = nodeY[n] - gy;
        const float dz = nodeZ[n] - gz;
        return sqrtf_fast(dx * dx + dy * dy + dz * dz);
    };

    int32_t heapSize = 0;
    auto heapPush = [&](int32_t node, float fVal) noexcept {
        if (heapSize >= MAX_TRANSIT_NODES * 4) return;
        int32_t idx = heapSize++;
        while (idx > 0) {
            const int32_t p = (idx - 1) >> 1;
            if (heapF[p] <= fVal) break;
            heapNodes[idx] = heapNodes[p];
            heapF[idx] = heapF[p];
            idx = p;
        }
        heapNodes[idx] = node;
        heapF[idx] = fVal;
    };

    auto heapPop = [&]() noexcept {
        const int32_t top = heapNodes[0];
        heapSize--;
        if (heapSize > 0) {
            const int32_t lastN = heapNodes[heapSize];
            const float lastF = heapF[heapSize];
            int32_t idx = 0;
            while (true) {
                int32_t best = idx;
                const int32_t l = (idx << 1) + 1;
                const int32_t r = l + 1;
                if (l < heapSize && heapF[l] < lastF && (r >= heapSize || heapF[l] <= heapF[r])) best = l;
                else if (r < heapSize && heapF[r] < lastF) best = r;
                if (best == idx) break;
                heapNodes[idx] = heapNodes[best];
                heapF[idx] = heapF[best];
                idx = best;
            }
            heapNodes[idx] = lastN;
            heapF[idx] = lastF;
        }
        return top;
    };

    gScore[startIdx] = 0.0f;
    heapPush(startIdx, heuristic(startIdx));

    bool found = false;
    while (heapSize > 0) {
        const int32_t cur = heapPop();
        if (closedFlags[cur]) continue;
        closedFlags[cur] = 1;
        if (cur == goalIdx) {
            found = true;
            break;
        }

        const float gCur = gScore[cur];
        for (int32_t e = adjHead[cur]; e >= 0; e = adjNext[e]) {
            if (excludePedestrian && adjIsPedestrian[e]) continue;
            const int32_t nb = adjTo[e];
            if (closedFlags[nb]) continue;
            const float tentG = gCur + adjWeight[e];
            if (tentG < gScore[nb]) {
                gScore[nb] = tentG;
                cameFrom[nb] = cur;
                heapPush(nb, tentG + heuristic(nb));
            }
        }
    }

    if (!found) return 0;

    // Backtrack reversed into heapNodes scratch, then write forward into outPathNodes
    int32_t revLen = 0;
    int32_t cur = goalIdx;
    while (cur >= 0 && revLen < MAX_TRANSIT_NODES) {
        heapNodes[revLen++] = cur;
        cur = cameFrom[cur];
    }
    outPathLen = revLen;
    for (int32_t i = 0; i < revLen; ++i) {
        outPathNodes[i] = heapNodes[revLen - 1 - i];
    }
    outPathLengthM = gScore[goalIdx];
    return outPathLen;
}

int32_t TransitGraphKernel::computeMultiSourceDijkstra(int32_t sourceCount, int32_t excludePedestrian) noexcept {
    for (int32_t i = 0; i < nodeCount; ++i) {
        outNodeDistM[i] = 1e24f;
        closedFlags[i] = 0;
    }

    int32_t heapSize = 0;
    auto heapPush = [&](int32_t node, float d) noexcept {
        if (heapSize >= MAX_TRANSIT_NODES * 4) return;
        int32_t idx = heapSize++;
        while (idx > 0) {
            const int32_t p = (idx - 1) >> 1;
            if (heapF[p] <= d) break;
            heapNodes[idx] = heapNodes[p];
            heapF[idx] = heapF[p];
            idx = p;
        }
        heapNodes[idx] = node;
        heapF[idx] = d;
    };

    const int32_t safeSrc = maxi(0, mini(sourceCount, MAX_TRANSIT_STOPS));
    for (int32_t s = 0; s < safeSrc; ++s) {
        const int32_t n = sourceNodes[s];
        if (n >= 0 && n < nodeCount) {
            outNodeDistM[n] = 0.0f;
            heapPush(n, 0.0f);
        }
    }

    int32_t reachedCount = 0;
    while (heapSize > 0) {
        const int32_t cur = heapNodes[0];
        heapSize--;
        if (heapSize > 0) {
            const int32_t lastN = heapNodes[heapSize];
            const float lastF = heapF[heapSize];
            int32_t idx = 0;
            while (true) {
                int32_t best = idx;
                const int32_t l = (idx << 1) + 1, r = l + 1;
                if (l < heapSize && heapF[l] < lastF && (r >= heapSize || heapF[l] <= heapF[r])) best = l;
                else if (r < heapSize && heapF[r] < lastF) best = r;
                if (best == idx) break;
                heapNodes[idx] = heapNodes[best];
                heapF[idx] = heapF[best];
                idx = best;
            }
            heapNodes[idx] = lastN;
            heapF[idx] = lastF;
        }

        if (closedFlags[cur]) continue;
        closedFlags[cur] = 1;
        reachedCount++;

        const float dCur = outNodeDistM[cur];
        for (int32_t e = adjHead[cur]; e >= 0; e = adjNext[e]) {
            if (excludePedestrian && adjIsPedestrian[e]) continue;
            const int32_t nb = adjTo[e];
            if (closedFlags[nb]) continue;
            const float nd = dCur + adjWeight[e];
            if (nd < outNodeDistM[nb]) {
                outNodeDistM[nb] = nd;
                heapPush(nb, nd);
            }
        }
    }
    return reachedCount;
}

int32_t TransitGraphKernel::buildBrtCorridorAndWalkability(
    const arscity::terrain::TerrainKernel* terrain,
    int32_t maxStops,
    float coverageRadiusM
) noexcept {
    outStopCount = 0;
    outRouteLengthM = 0.0f;
    outTransitCoveragePct = 0;
    outWalkabilityScore = 0;
    outAvgDistanceM = 0;

    if (nodeCount < 2 || adjEntryCount == 0) return 0;

    // Collect connected nodes
    int32_t startNode = -1, endNode = -1;
    int32_t connNodes[MAX_TRANSIT_NODES];
    int32_t connCount = 0;
    for (int32_t i = 0; i < nodeCount; ++i) {
        if (adjHead[i] >= 0) connNodes[connCount++] = i;
    }
    if (connCount < 2) return 0;

    startNode = connNodes[0];
    endNode = connNodes[connCount - 1];
    float bestSpanSq = -1.0f;
    const int32_t scanStep = maxi(1, connCount / 160);
    for (int32_t i = 0; i < connCount; i += scanStep) {
        const int32_t ni = connNodes[i];
        for (int32_t j = i + 1; j < connCount; j += scanStep) {
            const int32_t nj = connNodes[j];
            const float dx = nodeX[ni] - nodeX[nj], dy = nodeY[ni] - nodeY[nj], dz = nodeZ[ni] - nodeZ[nj];
            const float dSq = dx * dx + dy * dy + dz * dz;
            if (dSq > bestSpanSq) {
                bestSpanSq = dSq;
                startNode = ni;
                endNode = nj;
            }
        }
    }

    if (bldCount > 0) {
        float resX = 0, resZ = 0, comX = 0, comZ = 0;
        int32_t resN = 0, comN = 0;
        for (int32_t i = 0; i < bldCount; ++i) {
            if (bldIsResidential[i]) { resX += bldX[i]; resZ += bldZ[i]; resN++; }
            else { comX += bldX[i]; comZ += bldZ[i]; comN++; }
        }
        if (resN > 0 && comN > 0) {
            const float rcx = resX / static_cast<float>(resN), rcz = resZ / static_cast<float>(resN);
            const float ccx = comX / static_cast<float>(comN), ccz = comZ / static_cast<float>(comN);
            float minRSq = 1e24f, minCSq = 1e24f;
            for (int32_t k = 0; k < connCount; ++k) {
                const int32_t ni = connNodes[k];
                const float dr = (nodeX[ni] - rcx) * (nodeX[ni] - rcx) + (nodeZ[ni] - rcz) * (nodeZ[ni] - rcz);
                if (dr < minRSq) { minRSq = dr; startNode = ni; }
                const float dc = (nodeX[ni] - ccx) * (nodeX[ni] - ccx) + (nodeZ[ni] - ccz) * (nodeZ[ni] - ccz);
                if (dc < minCSq) { minCSq = dc; endNode = ni; }
            }
        }
    }

    int32_t pathLen = (startNode != endNode) ? findShortestPathAStar(startNode, endNode, 1) : 0;
    if (pathLen < 2) {
        outPathNodes[0] = startNode;
        outPathNodes[1] = endNode;
        outPathLen = 2;
        pathLen = 2;
    }

    float routeLen = 0.0f;
    float cumDist[MAX_TRANSIT_NODES];
    float px[MAX_TRANSIT_NODES], py[MAX_TRANSIT_NODES], pz[MAX_TRANSIT_NODES];
    for (int32_t i = 0; i < pathLen; ++i) {
        const int32_t n = outPathNodes[i];
        px[i] = nodeX[n];
        pz[i] = nodeZ[n];
        const float h = (terrain && terrain->hasHeightfield) ? terrain->getHeightAt(px[i], pz[i]) : nodeY[n];
        py[i] = maxf(0.08f, h + 0.16f);
        if (i > 0) {
            const float dx = px[i] - px[i - 1], dy = py[i] - py[i - 1], dz = pz[i] - pz[i - 1];
            routeLen += sqrtf_fast(dx * dx + dy * dy + dz * dz);
        }
        cumDist[i] = routeLen;
    }
    outRouteLengthM = routeLen;

    const int32_t targetStops = maxi(2, mini(mini(maxStops, MAX_TRANSIT_STOPS), static_cast<int32_t>(floorf_fast(routeLen / 75.0f)) + 1));
    for (int32_t s = 0; s < targetStops; ++s) {
        const float t = (targetStops == 1) ? 0.5f : (0.08f + (static_cast<float>(s) / static_cast<float>(targetStops - 1)) * 0.84f);
        const float targetD = t * routeLen;
        int32_t seg = 0;
        while (seg + 1 < pathLen - 1 && cumDist[seg + 1] < targetD) seg++;
        const float d0 = cumDist[seg];
        const float d1 = cumDist[mini(seg + 1, pathLen - 1)];
        const float segSpan = maxf(1e-5f, d1 - d0);
        const float u = clampf((targetD - d0) / segSpan, 0.0f, 1.0f);
        const int32_t segNext = mini(seg + 1, pathLen - 1);
        const float cx = lerpf(px[seg], px[segNext], u);
        const float cz = lerpf(pz[seg], pz[segNext], u);
        float tx = px[segNext] - px[seg];
        float tz = pz[segNext] - pz[seg];
        const float tLen = maxf(1e-5f, hypot2f(tx, tz));
        tx /= tLen; tz /= tLen;
        const float nx = -tz, nz = tx;
        const float wx = cx + nx * 6.2f;
        const float wz = cz + nz * 6.2f;
        const float wy = (terrain && terrain->hasHeightfield) ? maxf(0.05f, terrain->getHeightAt(wx, wz) + 0.12f) : 0.12f;

        stopX[s] = wx;
        stopY[s] = wy;
        stopZ[s] = wz;
        stopYaw[s] = atan2f_det(nx, nz);
    }
    outStopCount = targetStops;

    // 15-Minute Walkable City Score across all buildings
    int32_t coveredCount = 0;
    float sumMinDist = 0.0f;
    const float safeCovR = maxf(25.0f, coverageRadiusM);
    for (int32_t b = 0; b < bldCount; ++b) {
        float minD = 1e24f;
        for (int32_t s = 0; s < targetStops; ++s) {
            const float d = hypot2f(bldX[b] - stopX[s], bldZ[b] - stopZ[s]);
            if (d < minD) minD = d;
        }
        sumMinDist += minD;
        if (minD <= safeCovR) {
            outBldCovered[b] = 1;
            coveredCount++;
        } else {
            outBldCovered[b] = 0;
        }
    }

    const int32_t covPct = (bldCount > 0)
        ? static_cast<int32_t>(roundf_det((static_cast<float>(coveredCount) / static_cast<float>(bldCount)) * 100.0f))
        : (targetStops > 0 ? 100 : 0);
    const float avgDist = (bldCount > 0) ? (sumMinDist / static_cast<float>(bldCount)) : 0.0f;
    const float distScore = (bldCount > 0) ? maxf(0.0f, 100.0f - (avgDist / 4.5f)) : (targetStops > 0 ? 80.0f : 0.0f);
    const int32_t walkScore = static_cast<int32_t>(roundf_det(clampf(static_cast<float>(covPct) * 0.65f + distScore * 0.35f, 0.0f, 100.0f)));

    outTransitCoveragePct = covPct;
    outAvgDistanceM = static_cast<int32_t>(roundf_det(avgDist));
    outWalkabilityScore = walkScore;
    return outStopCount;
}

} // namespace arscity::transit
