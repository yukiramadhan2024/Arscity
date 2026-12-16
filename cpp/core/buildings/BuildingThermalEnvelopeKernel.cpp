#include "core/buildings/BuildingThermalEnvelopeKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void BuildingThermalEnvelopeKernel::reset() noexcept {
    bldCount = 0;
    outCityMeanOttv = 32.0f;
    outCompliantCount = 0;
}

int32_t BuildingThermalEnvelopeKernel::addEnvelopeBuilding(
    float w, float d, int32_t floors, float floorH, float yaw,
    float wwr, float shadingCoeff, float wallUVal
) noexcept {
    if (bldCount >= MAX_OTTV_BLDS) return bldCount;
    const int32_t idx = bldCount++;
    bldW[idx] = maxf(3.0f, w);
    bldD[idx] = maxf(3.0f, d);
    bldFloors[idx] = maxi(1, mini(30, floors));
    bldFloorH[idx] = clampf(floorH, 2.5f, 5.0f);
    bldYaw[idx] = yaw;
    bldWwr[idx] = clampf(wwr, 0.05f, 0.88f);
    bldShadingCoeff[idx] = clampf(shadingCoeff, 0.15f, 0.95f);
    bldWallUVal[idx] = clampf(wallUVal, 0.8f, 4.2f);
    return bldCount;
}

int32_t BuildingThermalEnvelopeKernel::evaluateOttvBatch(
    float outdoorMeanTempC, float solarPeakWm2
) noexcept {
    const int32_t n = maxi(0, mini(MAX_OTTV_BLDS, bldCount));
    if (n == 0) {
        outCityMeanOttv = 0.0f;
        outCompliantCount = 0;
        return 0;
    }

    // SNI 6389 Indonesian Tropical Constants:
    // TDek (equivalent wall delta T) = 15K, deltaT glazing = 5K, SF base factors N/E/S/W = 130, 112, 97, 243 W/m2
    constexpr float TD_WALL = 12.5f;
    constexpr float DT_GLASS = 5.0f;
    constexpr float U_GLASS = 5.1f;
    constexpr float WALL_SOLAR_ALPHA = 0.60f;
    const float tempOffset = clampf((outdoorMeanTempC - 26.0f) * 0.45f, -3.0f, 6.0f);
    const float solRatio = clampf(solarPeakWm2 / 850.0f, 0.4f, 1.35f);

    double sumOttv = 0.0;
    int32_t compliant = 0;

    for (int32_t i = 0; i < n; ++i) {
        const float w = bldW[i], d = bldD[i];
        const float h = static_cast<float>(bldFloors[i]) * bldFloorH[i];
        const float wwr = bldWwr[i];
        const float sc = bldShadingCoeff[i];
        const float uw = bldWallUVal[i];

        // Orientation-weighted Solar Factor across 4 facades rotated by bldYaw
        // East/West facades catch intense low-angle sun (SF ~210 vs North/South ~105)
        const float areaSideA = w * h; // Front/back facing +-cos(yaw), +-sin(yaw)
        const float areaSideB = d * h;
        const float totalFacadeArea = 2.0f * (areaSideA + areaSideB);

        const float ewProjA = absf(sinf_det(bldYaw[i]));
        const float ewProjB = absf(cosf_det(bldYaw[i]));
        const float sfA = lerpf(104.0f, 212.0f, ewProjA) * solRatio;
        const float sfB = lerpf(104.0f, 212.0f, ewProjB) * solRatio;
        const float effSf = (areaSideA * sfA + areaSideB * sfB) / maxf(1.0f, areaSideA + areaSideB);

        // SNI 6389 OTTV = alpha * (1 - WWR) * Uw * TDek + WWR * Uf * DT + SC * WWR * SF
        const float condWall = WALL_SOLAR_ALPHA * (1.0f - wwr) * uw * (TD_WALL + tempOffset);
        const float condGlass = wwr * U_GLASS * (DT_GLASS + tempOffset * 0.6f);
        const float radSolar = sc * wwr * effSf;
        const float ottv = clampf(condWall + condGlass + radSolar, 5.0f, 140.0f);

        // Roof Thermal Transfer Value (RTTV) reduced by tiled overhang & attic air gap
        const float roofArea = w * d;
        const float rttv = clampf((uw * 0.42f * (TD_WALL + 4.0f)) + 8.5f * solRatio, 8.0f, 65.0f);

        // Annual HVAC electric cooling estimate (COP 3.1, 2900 operating hours/yr)
        const float totalHeatW = ottv * totalFacadeArea + rttv * roofArea;
        const float annualKwh = (totalHeatW / 1000.0f) * (2900.0f / 3.1f);

        outOttvWm2[i] = ottv;
        outRttvWm2[i] = rttv;
        outAnnualHvacKwh[i] = annualKwh;
        const uint8_t ok = (ottv <= 35.0f) ? 1 : 0;
        outSniCompliant[i] = ok;
        if (ok) ++compliant;
        sumOttv += static_cast<double>(ottv);
    }

    outCityMeanOttv = static_cast<float>(sumOttv / static_cast<double>(n));
    outCompliantCount = compliant;
    return compliant;
}

} // namespace arscity::buildings
