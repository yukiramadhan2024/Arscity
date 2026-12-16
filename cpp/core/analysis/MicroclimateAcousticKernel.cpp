#include "core/analysis/MicroclimateAcousticKernel.hpp"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::analysis {

using namespace arscity::math;

namespace {

// Freestanding IEEE-754 base-2 logarithm & base-10 logarithm (accurate < 1e-4, zero <cmath>)
inline float log2_det(float x) noexcept {
    if (x <= 1e-12f) return -40.0f;
    union { float f; uint32_t u; } v{x};
    const int32_t exp = static_cast<int32_t>((v.u >> 23) & 0xFFu) - 127;
    v.u = (v.u & 0x007FFFFFu) | 0x3F800000u; // mantissa in [1, 2)
    const float m = v.f - 1.0f;
    // Remez minimax polynomial for log2(1 + m) on [0, 1]
    const float log2_1pm = m * (1.442695f + m * (-0.721347f + m * (0.480898f - 0.19824f * m)));
    return static_cast<float>(exp) + log2_1pm;
}

inline float log10_det(float x) noexcept {
    return log2_det(x) * 0.3010299957f;
}

inline float pow10_det(float x) noexcept {
    const float x2 = clampf(x * 3.321928095f, -30.0f, 30.0f);
    const float kf = floorf_fast(x2);
    const int32_t k = static_cast<int32_t>(kf);
    const float f = x2 - kf; // [0, 1)
    // Taylor/minimax 2^f on [0, 1]
    const float p = 1.0f + f * (0.693147f + f * (0.240226f + f * (0.055504f + 0.01112f * f)));
    const int32_t rawExp = (k + 127);
    if (rawExp <= 1) return 0.0f;
    union { uint32_t u; float f; } scale{static_cast<uint32_t>(rawExp) << 23};
    return scale.f * p;
}

} // namespace

void MicroclimateAcousticKernel::resetAll() noexcept {
    bldCount = 0;
    treeCount = 0;
    riverCount = 0;
    roadCount = 0;
}

int32_t MicroclimateAcousticKernel::addBuilding(
    float x, float z, float halfW, float halfD, float height,
    int32_t floors, float activityNoiseDba, float gsbM, int32_t isHeavyGlass
) noexcept {
    if (bldCount >= MAX_ENV_BUILDINGS) return -1;
    const int32_t i = bldCount++;
    bldX[i] = x;
    bldZ[i] = z;
    bldHalfW[i] = maxf(0.5f, halfW);
    bldHalfD[i] = maxf(0.5f, halfD);
    bldHeight[i] = maxf(2.0f, height);
    bldFloors[i] = maxi(1, floors);
    bldActivityNoise[i] = activityNoiseDba;
    bldGsbM[i] = gsbM;
    bldFacadeGlass[i] = isHeavyGlass ? 1 : 0;
    return i;
}

int32_t MicroclimateAcousticKernel::addTree(float x, float z, int32_t isDenseBuffer) noexcept {
    if (treeCount >= MAX_ENV_TREES) return -1;
    const int32_t i = treeCount++;
    treeX[i] = x;
    treeZ[i] = z;
    treeDenseBuffer[i] = isDenseBuffer ? 1 : 0;
    return i;
}

int32_t MicroclimateAcousticKernel::addRiverPoint(float x, float z) noexcept {
    if (riverCount >= MAX_ENV_RIVERS) return -1;
    const int32_t i = riverCount++;
    riverX[i] = x;
    riverZ[i] = z;
    return i;
}

int32_t MicroclimateAcousticKernel::addRoadSegment(float midX, float midZ, float width, float baseDba) noexcept {
    if (roadCount >= MAX_ENV_ROADS) return -1;
    const int32_t i = roadCount++;
    roadMidX[i] = midX;
    roadMidZ[i] = midZ;
    roadWidth[i] = maxf(2.0f, width);
    roadBaseDba[i] = baseDba;
    return i;
}

int32_t MicroclimateAcousticKernel::evaluateThermalPoints(
    int32_t queryCount,
    float baselineTempC,
    float tempIncreasePerFloor,
    float coolingPerTree,
    float coolingPerRiver,
    float bldRadius,
    float treeRadius,
    float riverRadius
) noexcept {
    const int32_t qN = maxi(0, mini(MAX_THERMAL_QUERIES, queryCount));
    const float bRad = maxf(1.0f, bldRadius);
    const float tRad = maxf(1.0f, treeRadius);
    const float rRad = maxf(1.0f, riverRadius);
    const float bRadSq = bRad * bRad;
    const float tRadSq = tRad * tRad;
    const float rRadSq = rRad * rRad;

    for (int32_t q = 0; q < qN; ++q) {
        const float qx = queryX[q];
        const float qz = queryZ[q];
        float temp = baselineTempC;

        for (int32_t b = 0; b < bldCount; ++b) {
            const float dx = bldX[b] - qx;
            const float dz = bldZ[b] - qz;
            const float d2 = dx * dx + dz * dz;
            if (d2 <= bRadSq) {
                const float falloff = 1.0f - sqrtf_fast(d2) / bRad;
                temp += static_cast<float>(bldFloors[b]) * tempIncreasePerFloor * falloff;
            }
        }

        for (int32_t t = 0; t < treeCount; ++t) {
            const float dx = treeX[t] - qx;
            const float dz = treeZ[t] - qz;
            const float d2 = dx * dx + dz * dz;
            if (d2 <= tRadSq) {
                const float falloff = 1.0f - sqrtf_fast(d2) / tRad;
                temp -= coolingPerTree * falloff;
            }
        }

        float minRivSq = rRadSq + 1.0f;
        for (int32_t r = 0; r < riverCount; ++r) {
            const float dx = riverX[r] - qx;
            const float dz = riverZ[r] - qz;
            const float d2 = dx * dx + dz * dz;
            if (d2 < minRivSq) minRivSq = d2;
        }
        if (minRivSq <= rRadSq) {
            const float falloff = 1.0f - sqrtf_fast(minRivSq) / rRad;
            temp -= coolingPerRiver * falloff;
        }

        // Round to 2 decimal places matching TS evaluateTemperatureAt
        const float rounded = floorf_fast(temp * 100.0f + 0.5f) / 100.0f;
        outTempC[q] = rounded;
        if (rounded <= 27.5f) outGrassHex[q] = 0x22c55e;
        else if (rounded <= 29.0f) outGrassHex[q] = 0x65a30d;
        else outGrassHex[q] = 0xd97706;
    }
    return qN;
}

int32_t MicroclimateAcousticKernel::evaluateBuildingAcoustics(float windowDampingBiasDba) noexcept {
    int32_t compliantCount = 0;

    for (int32_t i = 0; i < bldCount; ++i) {
        const float bx = bldX[i];
        const float bz = bldZ[i];

        float maxRoadNoise = 42.0f;
        for (int32_t r = 0; r < roadCount; ++r) {
            const float dist = hypot2f(bx - roadMidX[r], bz - roadMidZ[r]);
            const float d0 = roadWidth[r] * 0.5f + 1.0f;
            const float effD = maxf(d0, dist);
            const float atten = 10.0f * log10_det(effD / d0);
            const float rec = maxf(40.0f, roadBaseDba[r] - atten);
            if (rec > maxRoadNoise) maxRoadNoise = rec;
        }

        float sumPower = 0.0f;
        int32_t actCount = 0;
        for (int32_t o = 0; o < bldCount; ++o) {
            if (o == i || bldActivityNoise[o] <= 0.1f) continue;
            const float dist = hypot2f(bx - bldX[o], bz - bldZ[o]);
            const float effD = maxf(3.0f, dist);
            const float atten = 20.0f * log10_det(effD / 3.0f);
            const float rec = maxf(35.0f, bldActivityNoise[o] - atten);
            if (rec > 45.0f) {
                sumPower += pow10_det(rec * 0.1f);
                actCount++;
            }
        }
        const float actDba = (actCount > 0) ? (10.0f * log10_det(sumPower)) : 38.0f;

        const float gsb = bldGsbM[i];
        float gsbAtten = 0.0f;
        if (gsb >= 12.0f) gsbAtten = 8.0f;
        else if (gsb >= 8.0f) gsbAtten = 5.5f;
        else if (gsb >= 4.5f) gsbAtten = 3.0f;

        int32_t nearTrees = 0;
        float denseBuf = 0.0f;
        for (int32_t t = 0; t < treeCount; ++t) {
            const float dist = hypot2f(treeX[t] - bx, treeZ[t] - bz);
            if (treeDenseBuffer[t]) {
                if (dist <= 22.0f) denseBuf += 2.2f;
            } else if (dist <= 20.0f) {
                nearTrees++;
            }
        }
        const float treeBuf = minf(9.5f, static_cast<float>(nearTrees) * 0.85f + minf(5.5f, denseBuf));

        const float combinedRaw = 10.0f * log10_det(pow10_det(maxRoadNoise * 0.1f) + pow10_det(actDba * 0.1f));
        const float facadeDamp = (bldFacadeGlass[i] ? 16.0f : 12.0f) + windowDampingBiasDba;
        const float received = maxf(35.0f, combinedRaw - gsbAtten - treeBuf);
        const float indoor = maxf(28.0f, received - facadeDamp);
        const uint8_t sniOk = (received <= 55.0f) ? 1 : 0;

        outRoadNoiseDba[i] = maxRoadNoise;
        outActivityNoiseDba[i] = actDba;
        outTreeBufferDba[i] = treeBuf;
        outGsbAttenDba[i] = gsbAtten;
        outReceivedNoiseDba[i] = received;
        outSniCompliant[i] = sniOk;
        if (sniOk) compliantCount++;
    }
    return compliantCount;
}

int32_t MicroclimateAcousticKernel::evaluateSolarIrradiance(float sunHourWib) noexcept {
    if (bldCount <= 0) return 0;
    const float hClamped = clampf(sunHourWib, 6.0f, 18.0f);
    const float sunProgress = (hClamped - 6.0f) / 12.0f; // 0 (6am East) .. 0.5 (Noon) .. 1 (6pm West)
    const float elev = clampf(sinf_det(sunProgress * PI), 0.12f, 1.0f);
    const float sunDirX = -cosf_det(sunProgress * PI);
    const float sunDirY = elev;
    const float sunDirZ = 0.24f;
    const float invL = 1.0f / sqrtf_fast(sunDirX * sunDirX + sunDirY * sunDirY + sunDirZ * sunDirZ);
    const float rx = sunDirX * invL, ry = sunDirY * invL, rz = sunDirZ * invL;

    float sumDirect = 0.0f;
    for (int32_t i = 0; i < bldCount; ++i) {
        const float ox = bldX[i];
        const float oy = bldHeight[i] * 0.65f;
        const float oz = bldZ[i];

        bool shadowed = false;
        float skyObstruction = 0.0f;

        for (int32_t o = 0; o < bldCount; ++o) {
            if (o == i) continue;
            const float dx = bldX[o] - ox;
            const float dz = bldZ[o] - oz;
            const float distXZ = hypot2f(dx, dz);
            if (distXZ < 45.0f && bldHeight[o] > oy) {
                skyObstruction += clampf((bldHeight[o] - oy) / maxf(4.0f, distXZ), 0.0f, 0.35f);
            }
            // Ray-slab intersection against taller neighbor AABB
            if (ry > 0.05f && bldHeight[o] > oy) {
                const float t = (bldX[o] - ox) * rx + (bldZ[o] - oz) * rz;
                if (t > 1.0f && t < 80.0f) {
                    const float hitX = ox + rx * t;
                    const float hitY = oy + ry * t;
                    const float hitZ = oz + rz * t;
                    if (absf(hitX - bldX[o]) <= bldHalfW[o] &&
                        absf(hitZ - bldZ[o]) <= bldHalfD[o] &&
                        hitY <= bldHeight[o]) {
                        shadowed = true;
                    }
                }
            }
        }

        const float directRatio = shadowed ? (0.18f * elev) : elev;
        outSolarDirectRatio[i] = directRatio;
        outSkyViewFactor[i] = clampf(1.0f - minf(0.85f, skyObstruction * 0.45f), 0.15f, 1.0f);
        sumDirect += directRatio;
    }

    return static_cast<int32_t>((sumDirect / static_cast<float>(bldCount)) * 1000.0f);
}

} // namespace arscity::analysis
