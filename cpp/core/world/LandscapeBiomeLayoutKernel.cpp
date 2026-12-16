#include "core/world/LandscapeBiomeLayoutKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void LandscapeBiomeLayoutKernel::reset() noexcept {
    roadCount = 0;
    obbCount = 0;
    propCount = 0;
}

int32_t LandscapeBiomeLayoutKernel::addExclusionRoad(
    float ax, float az, float bx, float bz, float halfW
) noexcept {
    if (roadCount >= MAX_EXCL_ROADS) return roadCount;
    const int32_t idx = roadCount++;
    roadAx[idx] = ax; roadAz[idx] = az;
    roadBx[idx] = bx; roadBz[idx] = bz;
    roadHalfW[idx] = maxf(1.5f, halfW);
    return roadCount;
}

int32_t LandscapeBiomeLayoutKernel::addExclusionObb(
    float cx, float cz, float halfW, float halfD, float yaw
) noexcept {
    if (obbCount >= MAX_EXCL_OBBS) return obbCount;
    const int32_t idx = obbCount++;
    obbCx[idx] = cx; obbCz[idx] = cz;
    obbHalfW[idx] = maxf(0.5f, halfW);
    obbHalfD[idx] = maxf(0.5f, halfD);
    obbYaw[idx] = yaw;
    return obbCount;
}

bool LandscapeBiomeLayoutKernel::isExcluded(float x, float z) const noexcept {
    // 1. Strict Road Corridor Exclusion (dist < halfRoadW + 2.2m)
    for (int32_t r = 0; r < roadCount; ++r) {
        const float dx = roadBx[r] - roadAx[r];
        const float dz = roadBz[r] - roadAz[r];
        const float len2 = dx * dx + dz * dz;
        const float t = (len2 > 1e-4f) ? clampf(((x - roadAx[r]) * dx + (z - roadAz[r]) * dz) / len2, 0.0f, 1.0f) : 0.0f;
        const float px = roadAx[r] + dx * t;
        const float pz = roadAz[r] + dz * t;
        const float clearR = roadHalfW[r] + 2.2f;
        if (((x - px) * (x - px) + (z - pz) * (z - pz)) < (clearR * clearR)) {
            return true;
        }
    }

    // 2. Building / Lot Footprint OBB Exclusion
    for (int32_t o = 0; o < obbCount; ++o) {
        const float ca = cosf_det(-obbYaw[o]), sa = sinf_det(-obbYaw[o]);
        const float dx = x - obbCx[o], dz = z - obbCz[o];
        const float lx = dx * ca - dz * sa;
        const float lz = dx * sa + dz * ca;
        if (absf(lx) < (obbHalfW[o] + 1.2f) && absf(lz) < (obbHalfD[o] + 1.2f)) {
            return true;
        }
    }
    return false;
}

int32_t LandscapeBiomeLayoutKernel::scatterBiomeFloraInRegion(
    const arscity::terrain::TerrainKernel* terrain,
    float minX, float maxX, float minZ, float maxZ,
    int32_t maxTrees, uint32_t seed
) noexcept {
    if (!terrain || !terrain->hasHeightfield) return propCount;

    const float loX = minf(minX, maxX), hiX = maxf(minX, maxX);
    const float loZ = minf(minZ, maxZ), hiZ = maxf(minZ, maxZ);
    const float spanX = hiX - loX, spanZ = hiZ - loZ;
    if (spanX < 2.0f || spanZ < 2.0f) return propCount;

    uint32_t rng = seed ? seed : 0x4B1D9E71u;
    auto rand01 = [&]() noexcept -> float {
        rng ^= (rng << 13); rng ^= (rng >> 17); rng ^= (rng << 5);
        return static_cast<float>(rng & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
    };

    const int32_t targetNew = maxi(0, mini(MAX_BIOME_PROPS - propCount, maxTrees));
    const int32_t attempts = targetNew * 12;
    int32_t added = 0;

    for (int32_t a = 0; a < attempts && added < targetNew && propCount < MAX_BIOME_PROPS; ++a) {
        const float cx = loX + rand01() * spanX;
        const float cz = loZ + rand01() * spanZ;
        if (isExcluded(cx, cz)) continue;

        const float y = terrain->getHeightAt(cx, cz);
        if (y < 0.25f) continue; // Underwater exclusion

        // Finite-difference elevation gradient & slope angle
        const float hx = (terrain->getHeightAt(cx + 1.5f, cz) - terrain->getHeightAt(cx - 1.5f, cz)) / 3.0f;
        const float hz = (terrain->getHeightAt(cx, cz + 1.5f) - terrain->getHeightAt(cx, cz - 1.5f)) / 3.0f;
        const float gradMag = hypot2f(hx, hz);
        const float slopeDeg = atan2f_det(gradMag, 1.0f) * (180.0f / PI);
        if (slopeDeg > 34.0f) continue; // Steep cliff exclusion

        int32_t species = -1;
        float minSpacing = 7.5f;
        float yaw = rand01() * TWO_PI;
        float scale = lerpf(0.90f, 1.15f, rand01());

        if (y >= 0.25f && y <= 1.65f && slopeDeg < 20.0f) {
            // Sandy Beach Belt: Coconut Palms leaning toward water (-gradX, -gradZ)!
            species = SPECIES_COCONUT_PALM;
            minSpacing = 8.5f;
            if (gradMag > 1e-3f) {
                yaw = atan2f_det(-hx, -hz) + (rand01() - 0.5f) * 0.28f;
            }
            scale = lerpf(0.92f, 1.18f, rand01());
        } else if (y > 14.0f && y <= 42.0f && slopeDeg >= 6.0f && slopeDeg <= 33.0f) {
            // Mountain Slope Belt: Highland Pines
            species = SPECIES_HIGHLAND_PINE;
            minSpacing = 9.5f;
            scale = lerpf(0.85f, 1.25f, rand01());
        } else if (y > 1.65f && y <= 14.0f && slopeDeg < 22.0f && (a % 4 == 0)) {
            // Tropical Lowland Belt: sparse Rain Trees & Tabebuia
            species = ((rng & 1u) == 0u) ? SPECIES_RAIN_TREE : SPECIES_TABEBUIA;
            minSpacing = 12.0f;
            scale = lerpf(0.88f, 1.12f, rand01());
        } else {
            continue;
        }

        // Minimum spacing guard against existing trees
        const float minSep2 = minSpacing * minSpacing;
        bool tooClose = false;
        for (int32_t k = 0; k < propCount; ++k) {
            const float dx = propX[k] - cx;
            const float dz = propZ[k] - cz;
            if ((dx * dx + dz * dz) < minSep2) {
                tooClose = true;
                break;
            }
        }
        if (tooClose) continue;

        const int32_t slot = propCount++;
        propX[slot] = cx;
        propY[slot] = y;
        propZ[slot] = cz;
        propYaw[slot] = yaw;
        propScale[slot] = scale;
        propSpecies[slot] = species;
        ++added;
    }

    return propCount;
}

int32_t LandscapeBiomeLayoutKernel::resnapPropsToTerrain(
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    if (!terrain || !terrain->hasHeightfield) return 0;
    for (int32_t i = 0; i < propCount; ++i) {
        propY[i] = terrain->getHeightAt(propX[i], propZ[i]);
    }
    return propCount;
}

} // namespace arscity::world
