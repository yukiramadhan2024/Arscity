#include "core/zoning/LotEvaluationBatchKernel.hpp"

namespace arscity::zoning {

using namespace arscity::math;

void LotEvaluationBatchKernel::reset() noexcept {
    lotCount = 0;
    bldCount = 0;
    outCityMeanScore = 100.0f;
    outCityMeanKdh = 40.0f;
    outCompliantLotCount = 0;
    outViolatingLotCount = 0;
}

int32_t LotEvaluationBatchKernel::evaluateAllLots() noexcept {
    const int32_t nl = maxi(0, mini(MAX_EVAL_LOTS, lotCount));
    const int32_t nb = maxi(0, mini(MAX_EVAL_BLDS, bldCount));
    if (nl == 0) {
        outCityMeanScore = 100.0f;
        outCityMeanKdh = 100.0f;
        outCompliantLotCount = 0;
        outViolatingLotCount = 0;
        return 0;
    }

    double sumScore = 0.0;
    double sumKdh = 0.0;
    int32_t compliant = 0;
    int32_t violating = 0;

    for (int32_t i = 0; i < nl; ++i) {
        const float lw = maxf(2.0f, lotW[i]);
        const float ld = maxf(2.0f, lotD[i]);
        const float area = lw * ld;
        const float ca = cosf_det(-lotYaw[i]);
        const float sa = sinf_det(-lotYaw[i]);
        const float halfW = lw * 0.5f;
        const float halfD = ld * 0.5f;

        float footprintM2 = 0.0f;
        float totalFloorM2 = 0.0f;
        int32_t maxFoundFloors = 0;
        int32_t contained = 0;
        bool gsbViolated = false;

        for (int32_t b = 0; b < nb; ++b) {
            const float dx = bldCx[b] - lotCx[i];
            const float dz = bldCz[b] - lotCz[i];
            const float lx = dx * ca - dz * sa;
            const float lz = dx * sa + dz * ca;

            if (absf(lx) <= halfW && absf(lz) <= halfD) {
                ++contained;
                const float bw = maxf(1.0f, bldW[b]);
                const float bd = maxf(1.0f, bldD[b]);
                const float fp = bw * bd;
                const int32_t fl = maxi(1, bldFloors[b]);
                footprintM2 += fp;
                totalFloorM2 += fp * static_cast<float>(fl);
                if (fl > maxFoundFloors) maxFoundFloors = fl;

                // GSB setback distance checks inside lot local frame (+Z assumed road frontage)
                const float frontDist = (halfD - lz) - bd * 0.5f;
                const float sideDist = minf((halfW - lx) - bw * 0.5f, (lx + halfW) - bw * 0.5f);
                if (frontDist < lotMinGsbFront[i] - 0.10f || sideDist < lotMinGsbSide[i] - 0.10f) {
                    gsbViolated = true;
                }
            }
        }

        const float paved = clampf(lotPavedArea[i], 0.0f, maxf(0.0f, area - footprintM2));
        const float green = maxf(0.0f, area - footprintM2 - paved);

        const float kdbPct = clampf((footprintM2 / area) * 100.0f, 0.0f, 100.0f);
        const float klb = totalFloorM2 / area;
        const float kdhPct = clampf((green / area) * 100.0f, 0.0f, 100.0f);

        // SCS Urban Runoff C-factor (green ~0.18, roof/paving ~0.92)
        const float imperviousRatio = clampf((footprintM2 + paved) / area, 0.0f, 1.0f);
        const float runoffCoeff = lerpf(0.18f, 0.92f, imperviousRatio);

        uint32_t mask = VBIT_NONE;
        float penalty = 0.0f;

        if (kdbPct > lotMaxKdb[i] + 0.5f) {
            mask |= VBIT_KDB;
            penalty += minf(30.0f, (kdbPct - lotMaxKdb[i]) * 0.8f);
        }
        if (klb > lotMaxKlb[i] + 0.05f) {
            mask |= VBIT_KLB;
            penalty += minf(22.0f, (klb - lotMaxKlb[i]) * 12.0f);
        }
        if (kdhPct < lotMinKdh[i] - 0.5f) {
            mask |= VBIT_KDH;
            penalty += minf(28.0f, (lotMinKdh[i] - kdhPct) * 0.85f);
        }
        if (gsbViolated) {
            mask |= VBIT_GSB;
            penalty += 14.0f;
        }
        if (lotMaxFloors[i] > 0 && maxFoundFloors > lotMaxFloors[i]) {
            mask |= VBIT_FLOORS;
            penalty += 16.0f;
        }
        if (lotHasParking[i] < lotReqParking[i]) {
            mask |= VBIT_PARKING;
            penalty += 10.0f;
        }

        // Aesthetic Logic Engine (A1-A10) harmony score: rewards high green permeability & proportional KDB
        float score = 92.0f - penalty;
        if (kdhPct >= lotMinKdh[i] + 10.0f) score += 6.0f;
        if (contained > 0 && !gsbViolated) score += 2.0f;
        score = clampf(score, 5.0f, 100.0f);

        outAreaM2[i] = area;
        outFootprintM2[i] = footprintM2;
        outTotalFloorM2[i] = totalFloorM2;
        outKdbPct[i] = kdbPct;
        outKlb[i] = klb;
        outKdhPct[i] = kdhPct;
        outRunoffCoeff[i] = runoffCoeff;
        outAestheticScore[i] = score;
        outViolationMask[i] = mask;
        outContainedCount[i] = contained;

        if (mask == VBIT_NONE) ++compliant;
        else ++violating;

        sumScore += static_cast<double>(score);
        sumKdh += static_cast<double>(kdhPct);
    }

    outCityMeanScore = static_cast<float>(sumScore / static_cast<double>(nl));
    outCityMeanKdh = static_cast<float>(sumKdh / static_cast<double>(nl));
    outCompliantLotCount = compliant;
    outViolatingLotCount = violating;
    return compliant;
}

} // namespace arscity::zoning
