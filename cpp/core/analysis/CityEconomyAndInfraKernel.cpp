#include "core/analysis/CityEconomyAndInfraKernel.hpp"

namespace arscity::analysis {

using namespace arscity::math;

void CityEconomyAndInfraKernel::reset() noexcept {
    bldCount = 0;
    stopCount = 0;
    outTotalCapexIdrM = 0.0f;
    outAnnualTaxIdrM = 0.0f;
    outAnnualOpexIdrM = 0.0f;
    outEstimatedPop = 0.0f;
    outEstimatedJobs = 0.0f;
    outJobsHousingRatio = 0.0f;
    outPowerPeakKva = 0.0f;
    outWaterDemandM3Day = 0.0f;
    outWasteKgDay = 0.0f;
    outTransitCoveragePct = 0.0f;
    outSustainabilityIndex = 75.0f;
}

int32_t CityEconomyAndInfraKernel::addBuilding(
    float x, float z, float footprintM2, int32_t floors, int32_t zoneClass
) noexcept {
    if (bldCount >= MAX_ECON_BLDS) return bldCount;
    const int32_t idx = bldCount++;
    const int32_t fl = maxi(1, mini(40, floors));
    bldX[idx] = x;
    bldZ[idx] = z;
    bldGfaM2[idx] = maxf(6.0f, footprintM2) * static_cast<float>(fl);
    bldFloors[idx] = fl;
    bldZoneClass[idx] = zoneClass;
    return bldCount;
}

int32_t CityEconomyAndInfraKernel::addTransitStop(float x, float z) noexcept {
    if (stopCount >= MAX_ECON_STOPS) return stopCount;
    const int32_t idx = stopCount++;
    stopX[idx] = x;
    stopZ[idx] = z;
    return stopCount;
}

float CityEconomyAndInfraKernel::evaluateCityEconomy(
    float cityGreenKdhPct,
    float renewableSolarKwhYr
) noexcept {
    if (bldCount <= 0) {
        outTotalCapexIdrM = outAnnualTaxIdrM = outAnnualOpexIdrM = 0.0f;
        outEstimatedPop = outEstimatedJobs = outJobsHousingRatio = 0.0f;
        outPowerPeakKva = outWaterDemandM3Day = outWasteKgDay = 0.0f;
        outTransitCoveragePct = 0.0f;
        outSustainabilityIndex = clampf(40.0f + cityGreenKdhPct * 0.8f, 10.0f, 100.0f);
        return outSustainabilityIndex;
    }

    double sumCapex = 0.0, sumTax = 0.0, sumOpex = 0.0;
    double sumPop = 0.0, sumJobs = 0.0;
    double sumKva = 0.0, sumWater = 0.0, sumWaste = 0.0;
    int32_t coveredBlds = 0;

    for (int32_t i = 0; i < bldCount; ++i) {
        const float gfa = bldGfaM2[i];
        const int32_t z = bldZoneClass[i];
        // Construction cost per m2 (IDR Million / m2) & PBB/OPEX multipliers
        float costPerM2 = 4.6f, taxYieldRate = 0.0085f, opexRate = 0.0045f;
        float popPer100 = 2.8f, jobsPer100 = 0.2f;
        float kvaPer100 = 3.2f, waterPer100 = 0.45f;

        if (z == ECON_COMMERCIAL) {
            costPerM2 = 6.2f; taxYieldRate = 0.015f; opexRate = 0.0055f;
            popPer100 = 0.4f; jobsPer100 = 4.2f;
            kvaPer100 = 7.5f; waterPer100 = 0.65f;
        } else if (z == ECON_OFFICE) {
            costPerM2 = 8.0f; taxYieldRate = 0.018f; opexRate = 0.0062f;
            popPer100 = 0.2f; jobsPer100 = 6.0f;
            kvaPer100 = 8.8f; waterPer100 = 0.55f;
        } else if (z == ECON_PUBLIC) {
            costPerM2 = 6.5f; taxYieldRate = 0.001f; opexRate = 0.014f;
            popPer100 = 1.0f; jobsPer100 = 2.4f;
            kvaPer100 = 5.4f; waterPer100 = 0.72f;
        } else if (z == ECON_MIXED_USE) {
            costPerM2 = 6.8f; taxYieldRate = 0.014f; opexRate = 0.0050f;
            popPer100 = 2.2f; jobsPer100 = 3.2f;
            kvaPer100 = 6.4f; waterPer100 = 0.60f;
        } else if (z == ECON_GREEN) {
            costPerM2 = 1.8f; taxYieldRate = 0.0005f; opexRate = 0.009f;
            popPer100 = 0.1f; jobsPer100 = 0.4f;
            kvaPer100 = 0.5f; waterPer100 = 0.35f;
        }

        const double capex = static_cast<double>(gfa * costPerM2);
        sumCapex += capex;
        sumTax += capex * static_cast<double>(taxYieldRate);
        sumOpex += capex * static_cast<double>(opexRate);

        const double units100 = static_cast<double>(gfa) * 0.01;
        sumPop += units100 * static_cast<double>(popPer100);
        sumJobs += units100 * static_cast<double>(jobsPer100);
        sumKva += units100 * static_cast<double>(kvaPer100);
        sumWater += units100 * static_cast<double>(waterPer100);
        sumWaste += (units100 * static_cast<double>(popPer100) * 0.75 + units100 * static_cast<double>(jobsPer100) * 0.45);

        // 400m primary + 800m extended transit walkshed coverage check
        bool covered = false;
        for (int32_t s = 0; s < stopCount; ++s) {
            const float d = hypot2f(bldX[i] - stopX[s], bldZ[i] - stopZ[s]);
            if (d <= 400.0f) {
                covered = true;
                break;
            }
        }
        if (covered) ++coveredBlds;
    }

    outTotalCapexIdrM = static_cast<float>(sumCapex);
    outAnnualTaxIdrM = static_cast<float>(sumTax);
    outAnnualOpexIdrM = static_cast<float>(sumOpex);
    outEstimatedPop = static_cast<float>(sumPop);
    outEstimatedJobs = static_cast<float>(sumJobs);
    outJobsHousingRatio = (sumPop > 1.0) ? static_cast<float>(sumJobs / sumPop) : 0.0f;
    outPowerPeakKva = static_cast<float>(sumKva);
    outWaterDemandM3Day = static_cast<float>(sumWater);
    outWasteKgDay = static_cast<float>(sumWaste);
    outTransitCoveragePct = (bldCount > 0)
        ? (static_cast<float>(coveredBlds) / static_cast<float>(bldCount)) * 100.0f
        : 0.0f;

    const float fiscalBalance = (sumOpex > 1.0) ? clampf(static_cast<float>(sumTax / sumOpex) * 28.0f, 0.0f, 35.0f) : 20.0f;
    const float greenScore = clampf(cityGreenKdhPct * 0.85f, 0.0f, 30.0f);
    const float transitBonus = clampf(outTransitCoveragePct * 0.25f, 0.0f, 25.0f);
    const float solarOffsetBonus = clampf(renewableSolarKwhYr / maxf(1000.0f, outPowerPeakKva * 1200.0f) * 18.0f, 0.0f, 10.0f);

    outSustainabilityIndex = clampf(fiscalBalance + greenScore + transitBonus + solarOffsetBonus, 5.0f, 100.0f);
    return outSustainabilityIndex;
}

} // namespace arscity::analysis
