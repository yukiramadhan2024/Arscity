#include "core/world/WindAndFoliageSwayKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void WindAndFoliageSwayKernel::reset() noexcept {
    bldCount = 0;
    treeCount = 0;
    outMeanSpeedMs = 3.2f;
    outRustleDb = 36.0f;
}

int32_t WindAndFoliageSwayKernel::addBuildingObstacle(
    float cx, float cz, float w, float d, float h
) noexcept {
    if (bldCount >= MAX_WIND_BLDS) return bldCount;
    const int32_t idx = bldCount++;
    bldCx[idx] = cx; bldCz[idx] = cz;
    bldW[idx] = maxf(1.0f, w);
    bldD[idx] = maxf(1.0f, d);
    bldH[idx] = maxf(2.0f, h);
    return bldCount;
}

int32_t WindAndFoliageSwayKernel::addTreeSpecimen(
    float x, float z, float heightM, int32_t species
) noexcept {
    if (treeCount >= MAX_WIND_TREES) return treeCount;
    const int32_t idx = treeCount++;
    treeX[idx] = x; treeZ[idx] = z;
    treeH[idx] = maxf(1.5f, heightM);
    treeSpecies[idx] = species;
    return treeCount;
}

int32_t WindAndFoliageSwayKernel::evaluateWindField(
    float timeSec,
    float baseWindMs,
    float windDirRad,
    float weatherGustMult
) noexcept {
    const float wX = cosf_det(windDirRad);
    const float wZ = sinf_det(windDirRad);
    const float gustM = clampf(weatherGustMult, 0.25f, 3.5f);
    const float baseSpd = maxf(0.1f, baseWindMs) * gustM;

    if (treeCount <= 0) {
        outMeanSpeedMs = baseSpd;
        outRustleDb = clampf(26.0f + baseSpd * 3.8f, 24.0f, 72.0f);
        return 0;
    }

    double sumSpd = 0.0;
    for (int32_t i = 0; i < treeCount; ++i) {
        const float px = treeX[i];
        const float pz = treeZ[i];

        // Multi-harmonic coherent spatial gust field along wind direction
        const float travel = (px * wX + pz * wZ) * 0.045f - timeSec * (1.25f + baseSpd * 0.22f);
        const float cross = (-px * wZ + pz * wX) * 0.060f + timeSec * 0.45f;
        const float gust = 1.0f + 0.28f * sinf_det(travel) * cosf_det(cross) + 0.14f * sinf_det(travel * 2.3f + 0.7f);

        // Evaluate leeward wake sheltering & lateral Venturi street-canyon acceleration
        float channelMult = 1.0f;
        for (int32_t b = 0; b < bldCount; ++b) {
            const float dx = px - bldCx[b];
            const float dz = pz - bldCz[b];
            const float dist2 = dx * dx + dz * dz;
            const float maxRange = bldH[b] * 5.0f + 16.0f;
            if (dist2 > maxRange * maxRange) continue;

            const float downstream = dx * wX + dz * wZ;
            const float perp = absf(-dx * wZ + dz * wX);
            const float halfSpan = (bldW[b] + bldD[b]) * 0.35f;

            if (downstream > 0.0f && downstream < maxRange && perp < halfSpan + 1.5f) {
                // Directly behind building wake: wind shelter reduction
                const float fade = smoothstepf(downstream, 0.0f, maxRange);
                channelMult *= lerpf(0.45f, 1.0f, fade);
            } else if (absf(downstream) < halfSpan * 1.4f && perp >= halfSpan && perp < halfSpan + 8.0f) {
                // Flanking building corners: mild Venturi corridor speedup (+22%)
                const float edgeT = 1.0f - clampf((perp - halfSpan) / 8.0f, 0.0f, 1.0f);
                channelMult *= (1.0f + 0.22f * edgeT * minf(1.5f, bldH[b] / 12.0f));
            }
        }

        const float localSpd = baseSpd * gust * clampf(channelMult, 0.35f, 1.85f);
        const float vx = wX * localSpd;
        const float vz = wZ * localSpd;
        outWindX[i] = vx;
        outWindZ[i] = vz;

        // Species biomechanical crown flexibility tuning
        float flex = 0.022f;
        float freqMult = 2.1f;
        if (treeSpecies[i] == SWAY_COCONUT_PALM) {
            // Flexible tall beach trunk arches gracefully with coastal breeze
            flex = 0.044f;
            freqMult = 1.65f;
        } else if (treeSpecies[i] == SWAY_HIGHLAND_PINE) {
            // Conical highland pine sways stiffer at crown tip
            flex = 0.015f;
            freqMult = 2.45f;
        } else if (treeSpecies[i] == SWAY_BAMBOO_GROVE) {
            flex = 0.052f;
            freqMult = 2.85f;
        }

        const float osc = 0.65f + 0.35f * sinf_det(timeSec * freqMult + px * 0.21f + pz * 0.17f);
        const float hScale = clampf(treeH[i] / 7.5f, 0.4f, 1.8f);
        outBendX[i] = clampf(vx * flex * osc * hScale, -0.35f, 0.35f);
        outBendZ[i] = clampf(vz * flex * osc * hScale, -0.35f, 0.35f);
        outFlutterPhase[i] = timeSec * (3.5f + localSpd * 0.4f) + px * 0.33f - pz * 0.27f;

        sumSpd += static_cast<double>(localSpd);
    }

    outMeanSpeedMs = static_cast<float>(sumSpd / static_cast<double>(treeCount));
    outRustleDb = clampf(28.0f + outMeanSpeedMs * 4.2f, 24.0f, 74.0f);
    return treeCount;
}

} // namespace arscity::world
