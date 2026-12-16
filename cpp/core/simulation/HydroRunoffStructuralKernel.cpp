#include "core/simulation/HydroRunoffStructuralKernel.hpp"

namespace arscity::simulation {

using namespace arscity::math;

int32_t HydroRunoffStructuralKernel::addLot(
    float x, float z, float w, float l,
    float builtAreaM2, float kdhPct,
    int32_t wellCount, int32_t bioporeCount, float neighborImpactM3Hr
) noexcept {
    if (lotCount >= MAX_RUNOFF_LOTS) return -1;
    const int32_t i = lotCount++;
    lotX[i] = x;
    lotZ[i] = z;
    lotW[i] = maxf(2.0f, w);
    lotL[i] = maxf(2.0f, l);
    lotBuiltAreaM2[i] = maxf(0.0f, builtAreaM2);
    lotKdhPct[i] = clampf(kdhPct, 0.0f, 100.0f);
    lotWellCount[i] = maxi(0, wellCount);
    lotBioporeCount[i] = maxi(0, bioporeCount);
    lotNeighborImpactM3Hr[i] = neighborImpactM3Hr;
    return i;
}

int32_t HydroRunoffStructuralKernel::addMitigationItem(float x, float z, int32_t typeCode) noexcept {
    if (mitCount >= MAX_MITIGATION_ITEMS) return -1;
    const int32_t i = mitCount++;
    mitX[i] = x;
    mitZ[i] = z;
    mitType[i] = (typeCode == 0) ? 0 : 1; // 0 = retention_pond, 1 = bioswale_channel
    return i;
}

int32_t HydroRunoffStructuralKernel::evaluateLotsRunoff(float rainfallIntensityMmHr, float wetnessFactor) noexcept {
    const float intensity = maxf(1.0f, rainfallIntensityMmHr);
    const float w = clampf(wetnessFactor, 0.0f, 1.0f);
    int32_t puddleActiveCount = 0;

    for (int32_t i = 0; i < lotCount; ++i) {
        const float lotArea = lotW[i] * lotL[i];
        const float built = minf(lotArea, lotBuiltAreaM2[i]);
        const float kdhPct = lotKdhPct[i];
        const float greenArea = lotArea * (kdhPct / 100.0f);
        const float pavedArea = maxf(0.0f, lotArea - built - greenArea);

        const float weightedC = (built * 0.90f + greenArea * 0.20f + pavedArea * 0.65f) / maxf(1.0f, lotArea);
        const float baseRainVolM3 = lotArea * weightedC * (intensity / 1000.0f);
        const float effRainVolM3 = maxf(0.0f, baseRainVolM3 + lotNeighborImpactM3Hr[i] * 0.2f);

        int32_t ponds = 0;
        int32_t swales = 0;
        const float lx = lotX[i], lz = lotZ[i];
        for (int32_t m = 0; m < mitCount; ++m) {
            const float dx = mitX[m] - lx;
            const float dz = mitZ[m] - lz;
            if (dx * dx + dz * dz <= 10000.0f) { // 100m radius
                if (mitType[m] == 0) ponds++;
                else swales++;
            }
        }

        const float downstreamAidM3 = static_cast<float>(ponds) * 5.0f + static_cast<float>(swales) * 1.5f;
        const float absVolM3 = static_cast<float>(lotWellCount[i]) * 2.5f +
                               static_cast<float>(lotBioporeCount[i]) * 0.2f +
                               greenArea * 0.08f +
                               downstreamAidM3;
        const float unabsorbedM3 = maxf(0.0f, effRainVolM3 - absVolM3);
        const float openArea = maxf(10.0f, lotArea - built);
        float depthCm = floorf_fast(((unabsorbedM3 / openArea) * 100.0f) * 10.0f + 0.5f) / 10.0f;

        if (kdhPct >= 25.0f && (lotWellCount[i] >= 1 || lotBioporeCount[i] >= 2)) {
            depthCm = minf(1.5f, depthCm * 0.15f);
        }
        if (ponds > 0) {
            depthCm = minf(depthCm, depthCm * 0.35f);
        } else if (swales > 0) {
            depthCm = minf(depthCm, depthCm * 0.65f);
        }

        uint8_t risk = 0;
        if (depthCm >= 15.0f) risk = 2;
        else if (depthCm >= 5.0f) risk = 1;

        outLotFloodDepthCm[i] = depthCm;
        outLotUnabsorbedM3[i] = floorf_fast(unabsorbedM3 * 100.0f + 0.5f) / 100.0f;
        outLotRiskLevel[i] = risk;

        if (w > 0.02f && kdhPct < 15.0f) {
            const float deficit = clampf((15.0f - kdhPct) / 15.0f, 0.15f, 1.0f);
            const float depthBoost = clampf(depthCm / 12.0f, 0.25f, 1.0f);
            outLotPuddleIntensity[i] = clampf(w * (0.45f + 0.55f * deficit) * (0.65f + 0.35f * depthBoost), 0.0f, 1.0f);
            puddleActiveCount++;
        } else {
            outLotPuddleIntensity[i] = 0.0f;
        }
    }

    return puddleActiveCount;
}

int32_t HydroRunoffStructuralKernel::addStructuralBuilding(
    float w, float l, int32_t floors, float floorH, float overhang,
    int32_t isModularTimber, int32_t isSoftStoryPreset, int32_t isWaterlogged
) noexcept {
    if (structCount >= MAX_STRUCT_BLDS) return -1;
    const int32_t i = structCount++;
    stW[i] = maxf(1.0f, w);
    stL[i] = maxf(1.0f, l);
    stFloors[i] = maxi(1, floors);
    stFloorH[i] = maxf(2.4f, floorH);
    stOverhang[i] = maxf(0.0f, overhang);
    stIsModularTimber[i] = isModularTimber ? 1 : 0;
    stIsSoftStoryPreset[i] = isSoftStoryPreset ? 1 : 0;
    stIsWaterlogged[i] = isWaterlogged ? 1 : 0;
    return i;
}

int32_t HydroRunoffStructuralKernel::evaluateStructuralAndCost(
    float maxAllowableSpanM,
    float maxAspectRatio,
    float maxSlendernessRatio,
    float maxCantileverM
) noexcept {
    if (structCount <= 0) return 100;
    int32_t scoreSum = 0;

    for (int32_t i = 0; i < structCount; ++i) {
        int32_t score = 100;
        uint32_t flags = 0;

        const float w = stW[i], l = stL[i];
        const float minDim = maxf(1.0f, minf(w, l));
        const float maxDim = maxf(w, l);
        const float totalHeight = static_cast<float>(stFloors[i]) * stFloorH[i] + 2.5f;

        // 1. Span check
        const float effSpan = stIsModularTimber[i] ? (maxDim / 3.0f) : maxDim;
        if (effSpan > maxAllowableSpanM) {
            const float diff = effSpan - maxAllowableSpanM;
            const int32_t penalty = mini(30, static_cast<int32_t>(floorf_fast(diff * 5.0f + 0.5f)));
            score -= penalty;
            flags |= STRUCT_FLAG_EXCESSIVE_SPAN;
        }

        // 2. Plan aspect ratio check
        const float aspect = maxDim / minDim;
        if (aspect > maxAspectRatio) {
            score -= 20;
            flags |= STRUCT_FLAG_IRREGULAR_PLAN;
        }

        // 3. Soft story check
        if (stIsSoftStoryPreset[i]) {
            score -= 25;
            flags |= STRUCT_FLAG_SOFT_STORY;
        }

        // 4. Extreme slenderness check
        const float slenderness = totalHeight / minDim;
        if (slenderness > maxSlendernessRatio) {
            score -= 20;
            flags |= STRUCT_FLAG_EXTREME_SLENDERNESS;
        }

        // 5. Foundation depth & groundwater saturation check
        float foundDepth = 1.2f;
        if (stFloors[i] > 5) foundDepth = minf(12.0f, 6.0f + static_cast<float>(stFloors[i] - 6) * 0.5f);
        else if (stFloors[i] > 2) foundDepth = 2.5f;

        const float minReqDepth = (stFloors[i] <= 2) ? 1.0f : (stFloors[i] <= 5 ? 2.5f : 6.0f);
        if (foundDepth < minReqDepth) {
            score -= 20;
            flags |= STRUCT_FLAG_INADEQUATE_FOUNDATION;
        }
        if (stIsWaterlogged[i] && foundDepth < 2.0f) {
            score -= 15;
            flags |= STRUCT_FLAG_GROUNDWATER_SAT;
        }

        // 6. Cantilever overhang check
        if (stOverhang[i] > maxCantileverM) {
            score -= 15;
            flags |= STRUCT_FLAG_EXCESSIVE_CANTILEVER;
        }

        score = maxi(10, mini(100, score));
        outStructScore[i] = score;
        outStructFlags[i] = flags;
        outFoundationDepthM[i] = foundDepth;

        // Regional Construction Cost Estimator (RAB in millions IDR: ~4.8M/m2 base scaling cleanly by floor tier)
        const float totalGfa = w * l * static_cast<float>(stFloors[i]);
        const float unitCostM = (stFloors[i] <= 2) ? 4.8f : (stFloors[i] <= 5 ? 6.4f : 8.6f);
        outCostMillionsIdr[i] = totalGfa * unitCostM;

        scoreSum += score;
    }

    return scoreSum / structCount;
}

} // namespace arscity::simulation
