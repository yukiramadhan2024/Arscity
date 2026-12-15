#include "core/analysis/UrbanAnalysisKernel.hpp"

namespace arscity::analysis {

using namespace arscity::math;

namespace {

inline float round1(float x) noexcept {
    return roundf_det(x * 10.0f) * 0.1f;
}

inline float round2(float x) noexcept {
    return roundf_det(x * 100.0f) * 0.01f;
}

inline float addTwoDecibels(float a, float b) noexcept {
    const float sumP = pow10f_det(a * 0.1f) + pow10f_det(b * 0.1f);
    return round1(10.0f * log10f_det(maxf(1e-6f, sumP)));
}

} // namespace

void UrbanAnalysisKernel::reset() noexcept {
    buildingCount = 0;
    roadCount = 0;
    treeCount = 0;
    lotCount = 0;
    inundationCount = 0;
    treeGrid.clear(25.0f);
    lotGrid.clear(25.0f);
    commercialGrid.clear(40.0f);
}

int32_t UrbanAnalysisKernel::addBuilding(const AnalysisBuilding& b) noexcept {
    if (buildingCount >= MAX_ANALYSIS_BUILDINGS) return -1;
    const int32_t idx = buildingCount++;
    buildings[idx] = b;
    return idx;
}

int32_t UrbanAnalysisKernel::addRoad(float midX, float midZ, float width, float baseEmissionDba) noexcept {
    if (roadCount >= MAX_ANALYSIS_ROADS) return -1;
    const int32_t idx = roadCount++;
    roads[idx] = {midX, midZ, width, baseEmissionDba};
    return idx;
}

int32_t UrbanAnalysisKernel::addTree(
    float x,
    float z,
    float specificCoolingC,
    float denseAcousticDba,
    uint8_t isShadeTree
) noexcept {
    if (treeCount >= MAX_ANALYSIS_TREES) return -1;
    const int32_t idx = treeCount++;
    trees[idx] = {x, z, specificCoolingC, denseAcousticDba, isShadeTree};
    return idx;
}

int32_t UrbanAnalysisKernel::addLot(float x, float z, float kdhPercent, float kdbPercent) noexcept {
    if (lotCount >= MAX_ANALYSIS_LOTS) return -1;
    const int32_t idx = lotCount++;
    lots[idx] = {x, z, kdhPercent, kdbPercent};
    return idx;
}

void UrbanAnalysisKernel::buildSpatialIndices() noexcept {
    treeGrid.clear(25.0f);
    for (int32_t i = 0; i < treeCount; ++i) {
        treeGrid.insert(i, trees[i].x, trees[i].z);
    }
    lotGrid.clear(25.0f);
    for (int32_t i = 0; i < lotCount; ++i) {
        lotGrid.insert(i, lots[i].x, lots[i].z);
    }
    commercialGrid.clear(45.0f);
    for (int32_t i = 0; i < buildingCount; ++i) {
        if (buildings[i].commercialEmissionDba > 0.0f) {
            commercialGrid.insert(i, buildings[i].x, buildings[i].z);
        }
    }
}

int32_t UrbanAnalysisKernel::detectTopographicInundations(
    const terrain::TerrainKernel* terrain,
    float halfSize,
    float step,
    float weightedC
) noexcept {
    inundationCount = 0;
    if (!terrain || !terrain->hasHeightfield || step <= 0.5f) return 0;

    for (float x = -halfSize; x <= halfSize + 1e-3f; x += step) {
        for (float z = -halfSize; z <= halfSize + 1e-3f; z += step) {
            if (inundationCount >= MAX_INUNDATION_POINTS) return inundationCount;
            const float hC = terrain->getHeightAt(x, z);
            const float hN = terrain->getHeightAt(x, z - step);
            const float hS = terrain->getHeightAt(x, z + step);
            const float hE = terrain->getHeightAt(x + step, z);
            const float hW = terrain->getHeightAt(x - step, z);

            const float minSurr = minf(minf(hN, hS), minf(hE, hW));
            if (hC <= minSurr + 0.15f) {
                const float depthEst = maxf(0.1f, (minSurr - hC) + weightedC * 0.4f);
                const int32_t slot = inundationCount++;
                inunX[slot] = x;
                inunY[slot] = hC + 0.05f;
                inunZ[slot] = z;
                inunDepthM[slot] = round2(depthEst);
                inunRiskCode[slot] = depthEst > 0.4f ? 2 : (depthEst > 0.2f ? 1 : 0);
            }
        }
    }
    return inundationCount;
}

void UrbanAnalysisKernel::evaluateAcousticsBatch() noexcept {
    buildSpatialIndices();

    for (int32_t i = 0; i < buildingCount; ++i) {
        const AnalysisBuilding& b = buildings[i];

        // 1. Road traffic line-source noise attenuation: L = L0 - 10 * log10(d / d0)
        float maxRoadNoise = 42.0f;
        for (int32_t r = 0; r < roadCount; ++r) {
            const AnalysisRoad& rd = roads[r];
            const float dist = hypot2f(b.x - rd.midX, b.z - rd.midZ);
            const float d0 = rd.width * 0.5f + 1.0f;
            const float effD = maxf(d0, dist);
            const float atten = 10.0f * log10f_det(effD / d0);
            const float received = maxf(40.0f, rd.baseEmissionDba - atten);
            if (received > maxRoadNoise) maxRoadNoise = received;
        }

        // 2. Commercial point-source activity noise: L = L0 - 20 * log10(d / d0) (only > 45 dBA contributes)
        float actPowerSum = 0.0f;
        int32_t actCount = 0;
        commercialGrid.queryRadius(b.x, b.z, 120.0f, [&](int32_t otherIdx) -> bool {
            if (otherIdx == i) return true;
            const AnalysisBuilding& ob = buildings[otherIdx];
            const float dist = hypot2f(b.x - ob.x, b.z - ob.z);
            const float effD = maxf(3.0f, dist);
            const float atten = 20.0f * log10f_det(effD / 3.0f);
            const float rec = maxf(35.0f, ob.commercialEmissionDba - atten);
            if (rec > 45.0f) {
                actPowerSum += pow10f_det(rec * 0.1f);
                actCount++;
            }
            return true;
        });
        const float activityDba = actCount > 0 ? round1(10.0f * log10f_det(maxf(1e-6f, actPowerSum))) : 38.0f;

        // 3. Front GSB Setback Attenuation
        float gsbAtten = 0.0f;
        if (b.gsbFrontM >= 12.0f) gsbAtten = 8.0f;
        else if (b.gsbFrontM >= 8.0f) gsbAtten = 5.5f;
        else if (b.gsbFrontM >= 4.5f) gsbAtten = 3.0f;

        // 4. O(1) SpatialHash Tree Acoustic Buffering (radius 22m)
        int32_t nearbyTrees = 0;
        float denseBuf = 0.0f;
        treeGrid.queryRadius(b.x, b.z, 22.0f, [&](int32_t tIdx) -> bool {
            const AnalysisTree& tr = trees[tIdx];
            const float d = hypot2f(tr.x - b.x, tr.z - b.z);
            if (tr.denseAcousticDba > 0.0f && d <= 22.0f) {
                denseBuf = maxf(denseBuf, tr.denseAcousticDba);
            }
            if (tr.isShadeTree && d <= 18.0f) {
                nearbyTrees++;
            }
            return true;
        });
        const float treeBuf = maxf(denseBuf, minf(6.5f, static_cast<float>(nearbyTrees) * 2.2f));

        // 5. Total outdoor & indoor dBA with Tropical Opening Dilemma
        const float totalRaw = addTwoDecibels(maxRoadNoise, activityDba);
        const float receivedOutdoor = maxf(38.0f, round1(totalRaw - gsbAtten - treeBuf));

        float facadeDamp = 18.0f;
        uint8_t dilemma = 0;
        if (b.hasCrossVent) {
            if (receivedOutdoor > 62.0f) {
                facadeDamp = 8.0f;
                dilemma = 1;
            } else {
                facadeDamp = 12.0f;
            }
        }
        if (b.doorOpenRatio > 0.05f) {
            facadeDamp = maxf(5.0f, facadeDamp - b.doorOpenRatio * 9.0f);
        }
        const float indoorDba = maxf(28.0f, round1(receivedOutdoor - facadeDamp));
        const float threshold = b.isCommercial ? 65.0f : 55.0f;
        const int32_t status = (receivedOutdoor > threshold + 10.0f) ? 2 : (receivedOutdoor > threshold ? 1 : 0);

        acRoadDba[i] = round1(maxRoadNoise);
        acActivityDba[i] = round1(activityDba);
        acGsbAttenDba[i] = gsbAtten;
        acTreeBufferDba[i] = round1(treeBuf);
        acReceivedOutdoorDba[i] = receivedOutdoor;
        acFacadeDampingDba[i] = round1(facadeDamp);
        acIndoorDba[i] = indoorDba;
        acStatusCode[i] = status;
        acDilemmaFlag[i] = dilemma;
    }
}

void UrbanAnalysisKernel::evaluateThermalBatch(float outdoorBaselineTempC) noexcept {
    buildSpatialIndices();

    for (int32_t i = 0; i < buildingCount; ++i) {
        const AnalysisBuilding& b = buildings[i];

        // 1. O(1) SpatialHash Shade Tree & Microclimate Cooling (radius 25m)
        bool hasShade = false;
        int32_t neighborCoolTrees = 0;
        float specificCoolC = 0.0f;

        treeGrid.queryRadius(b.x, b.z, 25.0f, [&](int32_t tIdx) -> bool {
            const AnalysisTree& tr = trees[tIdx];
            const float d = hypot2f(tr.x - b.x, tr.z - b.z);
            if (tr.isShadeTree) {
                if (d <= 18.0f) hasShade = true;
                else if (d <= 25.0f) neighborCoolTrees++;
            }
            if (d <= 25.0f && tr.specificCoolingC > specificCoolC) {
                specificCoolC = tr.specificCoolingC;
            }
            return true;
        });

        // 2. O(1) SpatialHash Cellular Automata Lot Diffusion (radius 25m)
        float nCool = 0.0f;
        float nHeat = 0.0f;
        float nRunoff = 0.0f;
        float nWaterAid = 0.0f;

        lotGrid.queryRadius(b.x, b.z, 25.0f, [&](int32_t lIdx) -> bool {
            const AnalysisLot& l = lots[lIdx];
            const float d = hypot2f(l.x - b.x, l.z - b.z);
            if (d <= 25.0f && d > 1.0f) {
                if (l.kdhPercent >= 30.0f) {
                    nCool += 0.6f;
                    nWaterAid += 0.3f;
                }
                if (l.kdbPercent > 75.0f && l.kdhPercent < 15.0f) {
                    nHeat += 0.8f;
                    nRunoff += 0.4f;
                }
            }
            return true;
        });

        nCool += minf(1.5f, static_cast<float>(neighborCoolTrees) * 0.5f);
        nCool = minf(3.0f, round1(nCool));
        nHeat = minf(2.0f, round1(nHeat));
        nRunoff = round1(nRunoff);
        nWaterAid = round1(nWaterAid);

        // 3. Indoor temperature & Monthly AC Cost estimation
        const float ventBenefit = (b.hasCrossVent ? 2.4f : 0.0f) + b.doorOpenRatio * 0.8f;
        const float overhangBenefit = b.roofOverhang >= 1.2f ? 1.6f : (b.roofOverhang < 0.8f ? -1.0f : 0.5f);
        const float treeBenefit = maxf(hasShade ? 1.8f : 0.0f, specificCoolC);

        const float indoorT = round1(
            outdoorBaselineTempC - ventBenefit - overhangBenefit - treeBenefit - b.riverCoolingBonusC + nHeat - nCool
        );

        float acKw = 0.0f;
        float monthlyIdr = 0.0f;
        if (indoorT > 27.0f) {
            const float deltaT = indoorT - 24.0f;
            acKw = maxf(0.4f, b.totalFloorArea * 0.075f * (deltaT / 3.0f));
            monthlyIdr = roundf_det(acKw * 10.0f * 30.0f * 1500.0f);
        }

        const float minDim = minf(b.width, b.length);
        int32_t score = b.hasCrossVent ? 85 : 45;
        if (minDim <= 8.0f) score += 10;
        else if (minDim >= 18.0f) score -= 15;
        if (b.isJogloOrHall) score = mini(98, score + 10);
        score = maxi(20, mini(98, score));

        thIndoorTempC[i] = indoorT;
        thNeighborhoodCoolingC[i] = nCool;
        thNeighborhoodHeatC[i] = nHeat;
        thRunoffSurplus[i] = nRunoff;
        thWaterAid[i] = nWaterAid;
        thAcPowerKw[i] = acKw;
        thMonthlyAcCostIdr[i] = monthlyIdr;
        thCrossVentScore[i] = score;
        thHasShadeTrees[i] = hasShade ? 1 : 0;
    }
}

void UrbanAnalysisKernel::evaluateSolarBatch(
    float sunDirX,
    float sunDirY,
    float sunDirZ,
    float sunAltitudeRad,
    float sunIntensity,
    int32_t isDaylight
) noexcept {
    const float sinAlt = sinf_det(sunAltitudeRad);
    const float cosAlt = maxf(1e-4f, cosf_det(sunAltitudeRad));
    const float tanAlt = sinAlt / cosAlt;

    for (int32_t i = 0; i < buildingCount; ++i) {
        const AnalysisBuilding& b = buildings[i];

        const float shadowLen = (isDaylight && sunAltitudeRad > 0.05f && tanAlt > 1e-4f)
            ? minf(200.0f, b.heightM / tanAlt)
            : 0.0f;

        const float cosR = cosf_det(b.rotationY);
        const float sinR = sinf_det(b.rotationY);

        auto faceHeat = [&](float nx, float nz) -> float {
            if (!isDaylight) return 0.0f;
            const float d = maxf(0.0f, nx * sunDirX + nz * sunDirZ);
            return roundf_det(d * sunIntensity * 100.0f);
        };

        const float overhang = b.roofOverhang > 0.0f ? b.roofOverhang : 0.8f;
        const float prot = maxf(0.55f, 1.0f - overhang * 0.28f);

        const float eH = roundf_det(faceHeat( cosR, -sinR) * prot);
        const float wH = roundf_det(faceHeat(-cosR,  sinR) * prot);
        const float nH = roundf_det(faceHeat( sinR,  cosR) * prot);
        const float sH = roundf_det(faceHeat(-sinR, -cosR) * prot);
        const float avgH = (eH + wH + nH + sH) * 0.25f;
        const float comfort = maxf(10.0f, roundf_det(100.0f - avgH * 0.75f));

        solEastScore[i] = eH;
        solWestScore[i] = wH;
        solNorthScore[i] = nH;
        solSouthScore[i] = sH;
        solComfortScore[i] = comfort;
        solShadowLenM[i] = shadowLen;
    }
    (void)sunDirY;
}

} // namespace arscity::analysis
