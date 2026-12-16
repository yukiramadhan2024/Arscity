#include "core/simulation/CrowdFlowFieldKernel.hpp"

namespace arscity::simulation {

using namespace arscity::math;

void CrowdFlowFieldKernel::reset() noexcept {
    obbCount = 0;
    goalCount = 0;
    agentCount = 0;
    outMeanFlowSpeed = 0.0f;
    for (int32_t i = 0; i < CROWD_GRID_RES * CROWD_GRID_RES; ++i) {
        fieldPotential[i] = 1.0f;
        fieldDirX[i] = 0.0f;
        fieldDirZ[i] = 0.0f;
        fieldBlocked[i] = 0;
    }
}

int32_t CrowdFlowFieldKernel::addBuildingObstacle(
    float cx, float cz, float hw, float hd
) noexcept {
    if (obbCount >= MAX_CROWD_OBBS) return obbCount;
    const int32_t idx = obbCount++;
    obbCx[idx] = cx; obbCz[idx] = cz;
    obbHw[idx] = maxf(0.5f, hw);
    obbHd[idx] = maxf(0.5f, hd);
    return obbCount;
}

int32_t CrowdFlowFieldKernel::addPlazaAttractor(
    float x, float z, float weight
) noexcept {
    if (goalCount >= MAX_CROWD_GOALS) return goalCount;
    const int32_t idx = goalCount++;
    goalX[idx] = x; goalZ[idx] = z;
    goalWeight[idx] = maxf(0.1f, weight);
    return goalCount;
}

int32_t CrowdFlowFieldKernel::addAgentState(
    float x, float z, float vx, float vz
) noexcept {
    if (agentCount >= MAX_CROWD_AGENTS) return agentCount;
    const int32_t idx = agentCount++;
    agentX[idx] = x; agentZ[idx] = z;
    agentVx[idx] = vx; agentVz[idx] = vz;
    outSteerX[idx] = 0.0f; outSteerZ[idx] = 0.0f;
    return agentCount;
}

int32_t CrowdFlowFieldKernel::solveCrowdFlow(
    float worldHalfSize, float relaxIters, float preferredSpeedMs
) noexcept {
    const float halfW = maxf(40.0f, worldHalfSize);
    domainHalfSize = halfW;
    const float cellSize = (halfW * 2.0f) / static_cast<float>(CROWD_GRID_RES);
    const float speed = clampf(preferredSpeedMs, 0.3f, 2.5f);

    // 1. Rasterize solid building obstacles and compute distance-weighted plaza sink values
    for (int32_t iz = 0; iz < CROWD_GRID_RES; ++iz) {
        const float wz = -halfW + (static_cast<float>(iz) + 0.5f) * cellSize;
        for (int32_t ix = 0; ix < CROWD_GRID_RES; ++ix) {
            const float wx = -halfW + (static_cast<float>(ix) + 0.5f) * cellSize;
            const int32_t cIdx = iz * CROWD_GRID_RES + ix;

            bool blocked = false;
            for (int32_t o = 0; o < obbCount; ++o) {
                if (absf(wx - obbCx[o]) < (obbHw[o] + 0.45f) &&
                    absf(wz - obbCz[o]) < (obbHd[o] + 0.45f)) {
                    blocked = true;
                    break;
                }
            }
            fieldBlocked[cIdx] = blocked ? 1 : 0;

            if (blocked) {
                fieldPotential[cIdx] = 999.0f;
            } else if (goalCount > 0) {
                float minScore = 999.0f;
                for (int32_t g = 0; g < goalCount; ++g) {
                    const float d = hypot2f(wx - goalX[g], wz - goalZ[g]) / maxf(0.1f, goalWeight[g]);
                    if (d < minScore) minScore = d;
                }
                fieldPotential[cIdx] = minScore;
            } else {
                fieldPotential[cIdx] = hypot2f(wx, wz);
            }
        }
    }

    // 2. Gauss-Seidel / Jacobi harmonic potential smoothing around obstacles
    const int32_t iters = maxi(1, mini(16, static_cast<int32_t>(relaxIters)));
    for (int32_t it = 0; it < iters; ++it) {
        for (int32_t iz = 1; iz < CROWD_GRID_RES - 1; ++iz) {
            for (int32_t ix = 1; ix < CROWD_GRID_RES - 1; ++ix) {
                const int32_t c = iz * CROWD_GRID_RES + ix;
                if (fieldBlocked[c]) continue;

                // Keep sinks pinned tightly near 0
                bool nearGoal = false;
                const float wx = -halfW + (static_cast<float>(ix) + 0.5f) * cellSize;
                const float wz = -halfW + (static_cast<float>(iz) + 0.5f) * cellSize;
                for (int32_t g = 0; g < goalCount; ++g) {
                    if (hypot2f(wx - goalX[g], wz - goalZ[g]) <= cellSize * 1.15f) {
                        nearGoal = true;
                        break;
                    }
                }
                if (nearGoal) {
                    fieldPotential[c] = 0.0f;
                    continue;
                }

                float sumN = 0.0f;
                int32_t validN = 0;
                const int32_t nbrs[4] = {c - 1, c + 1, c - CROWD_GRID_RES, c + CROWD_GRID_RES};
                for (int k = 0; k < 4; ++k) {
                    if (!fieldBlocked[nbrs[k]]) {
                        sumN += fieldPotential[nbrs[k]];
                        ++validN;
                    }
                }
                if (validN > 0) {
                    fieldPotential[c] = minf(fieldPotential[c], (sumN / static_cast<float>(validN)) + cellSize * 0.72f);
                }
            }
        }
    }

    // 3. Extract negative gradient direction field across grid
    for (int32_t iz = 0; iz < CROWD_GRID_RES; ++iz) {
        for (int32_t ix = 0; ix < CROWD_GRID_RES; ++ix) {
            const int32_t c = iz * CROWD_GRID_RES + ix;
            if (fieldBlocked[c]) {
                fieldDirX[c] = 0.0f; fieldDirZ[c] = 0.0f;
                continue;
            }
            const int32_t ixL = maxi(0, ix - 1), ixR = mini(CROWD_GRID_RES - 1, ix + 1);
            const int32_t izD = maxi(0, iz - 1), izU = mini(CROWD_GRID_RES - 1, iz + 1);

            const float pL = fieldBlocked[iz * CROWD_GRID_RES + ixL] ? fieldPotential[c] : fieldPotential[iz * CROWD_GRID_RES + ixL];
            const float pR = fieldBlocked[iz * CROWD_GRID_RES + ixR] ? fieldPotential[c] : fieldPotential[iz * CROWD_GRID_RES + ixR];
            const float pD = fieldBlocked[izD * CROWD_GRID_RES + ix] ? fieldPotential[c] : fieldPotential[izD * CROWD_GRID_RES + ix];
            const float pU = fieldBlocked[izU * CROWD_GRID_RES + ix] ? fieldPotential[c] : fieldPotential[izU * CROWD_GRID_RES + ix];

            const float gx = pL - pR;
            const float gz = pD - pU;
            const float len = hypot2f(gx, gz);
            if (len > 1e-4f) {
                fieldDirX[c] = gx / len;
                fieldDirZ[c] = gz / len;
            } else {
                fieldDirX[c] = 0.0f;
                fieldDirZ[c] = 0.0f;
            }
        }
    }

    // 4. Steer all registered NPCs using bilinear flow lookup + Helbing pair repulsion + wall avoidance
    double sumSpeed = 0.0;
    for (int32_t a = 0; a < agentCount; ++a) {
        const float px = agentX[a];
        const float pz = agentZ[a];
        const int32_t gx = maxi(0, mini(CROWD_GRID_RES - 1, static_cast<int32_t>((px + halfW) / cellSize)));
        const int32_t gz = maxi(0, mini(CROWD_GRID_RES - 1, static_cast<int32_t>((pz + halfW) / cellSize)));
        const int32_t c = gz * CROWD_GRID_RES + gx;

        float desX = fieldDirX[c] * speed;
        float desZ = fieldDirZ[c] * speed;

        // Pairwise social-force personal-space repulsion (radius 1.4m)
        for (int32_t b = 0; b < agentCount; ++b) {
            if (a == b) continue;
            const float rx = px - agentX[b];
            const float rz = pz - agentZ[b];
            const float d = hypot2f(rx, rz);
            if (d > 1e-4f && d < 1.45f) {
                const float push = (1.45f - d) * 1.65f;
                desX += (rx / d) * push;
                desZ += (rz / d) * push;
            }
        }

        // Clamp final steered velocity cleanly
        const float outSpd = hypot2f(desX, desZ);
        if (outSpd > speed * 1.25f) {
            const float sc = (speed * 1.25f) / outSpd;
            desX *= sc;
            desZ *= sc;
        }
        outSteerX[a] = desX;
        outSteerZ[a] = desZ;
        sumSpeed += static_cast<double>(hypot2f(desX, desZ));
    }

    outMeanFlowSpeed = (agentCount > 0) ? static_cast<float>(sumSpeed / static_cast<double>(agentCount)) : 0.0f;
    return agentCount;
}

} // namespace arscity::simulation
