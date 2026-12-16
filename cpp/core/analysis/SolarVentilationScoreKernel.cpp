#include "core/analysis/SolarVentilationScoreKernel.hpp"

namespace arscity::analysis {

using namespace arscity::math;

void SolarVentilationScoreKernel::reset() noexcept {
    bldCount = 0;
    outSolarAltDeg = 45.0f;
    outSolarAzimDeg = 90.0f;
    outDniWm2 = 750.0f;
    outDhiWm2 = 140.0f;
    outAnnualPvKwh = 0.0f;
    outCo2SavedTons = 0.0f;
    outWindCorridorPermeability = 1.0f;
    outCityScore = 85.0f;
}

void SolarVentilationScoreKernel::computeSolarEphemeris(
    float hourWib,
    int32_t dayOfYear,
    float latitudeDeg
) noexcept {
    const float latRad = latitudeDeg * (PI / 180.0f);
    const float h = clampf(hourWib, 0.0f, 24.0f);
    const float d = static_cast<float>(maxi(1, mini(365, dayOfYear)));

    // Cooper equation solar declination
    const float declRad = (23.45f * (PI / 180.0f)) * sinf_det(((2.0f * PI) / 365.0f) * (d - 81.0f));
    const float hourAngleRad = ((h - 12.0f) * 15.0f) * (PI / 180.0f);

    const float sinAlt = clampf(
        sinf_det(latRad) * sinf_det(declRad) + cosf_det(latRad) * cosf_det(declRad) * cosf_det(hourAngleRad),
        -1.0f, 1.0f
    );
    const float altRad = atan2f_det(sinAlt, sqrtf_fast(maxf(1e-6f, 1.0f - sinAlt * sinAlt)));
    const float altDeg = altRad * (180.0f / PI);

    // Azimuth vector
    const float cosAlt = maxf(1e-4f, cosf_det(altRad));
    const float sinAz = -cosf_det(declRad) * sinf_det(hourAngleRad) / cosAlt;
    const float cosAz = (sinf_det(declRad) - sinAlt * sinf_det(latRad)) / (cosAlt * maxf(1e-4f, cosf_det(latRad)));
    float azDeg = atan2f_det(sinAz, cosAz) * (180.0f / PI);
    if (azDeg < 0.0f) azDeg += 360.0f;

    outSolarAltDeg = altDeg;
    outSolarAzimDeg = azDeg;
    const float azRad = azDeg * (PI / 180.0f);
    outSunVec[0] = cosAlt * sinf_det(azRad);
    outSunVec[1] = sinAlt;
    outSunVec[2] = -cosAlt * cosf_det(azRad);

    // Ineichen / Kasten clear-sky equatorial irradiance model
    if (altDeg > 1.0f) {
        const float sinA = maxf(0.03f, sinAlt);
        const float am = 1.0f / sinA;
        // Fast exp(-0.095 * am) using rational Padé [2/2] approximation for negative argument
        const float x = clampf(0.095f * am, 0.0f, 4.0f);
        const float transmittance = 1.0f / (1.0f + x + 0.5f * x * x);
        outDniWm2 = clampf(1361.0f * 0.72f * transmittance, 0.0f, 1020.0f);
        outDhiWm2 = clampf(145.0f * sinA + 25.0f, 0.0f, 220.0f);
    } else {
        outDniWm2 = 0.0f;
        outDhiWm2 = 0.0f;
    }
}

float SolarVentilationScoreKernel::evaluateUrbanSolarVentAndScore(
    float hourWib,
    int32_t dayOfYear,
    float windAzimuthRad,
    float cityMeanKdhPct,
    float walkabilityScore
) noexcept {
    computeSolarEphemeris(hourWib, dayOfYear, -7.7956f);

    const int32_t n = maxi(0, mini(MAX_SOLAR_BLDS, bldCount));
    if (n == 0) {
        outAnnualPvKwh = 0.0f;
        outCo2SavedTons = 0.0f;
        outWindCorridorPermeability = 1.0f;
        const float score = clampf(0.55f * cityMeanKdhPct + 0.45f * walkabilityScore + 25.0f, 0.0f, 100.0f);
        outCityScore = score;
        return score;
    }

    const float sunHorX = outSunVec[0];
    const float sunHorZ = outSunVec[2];
    const float sunHorLen = hypot2f(sunHorX, sunHorZ);
    const float sDirX = (sunHorLen > 1e-4f) ? (sunHorX / sunHorLen) : 1.0f;
    const float sDirZ = (sunHorLen > 1e-4f) ? (sunHorZ / sunHorLen) : 0.0f;
    const float tanAlt = clampf(outSunVec[1] / maxf(0.15f, sunHorLen), 0.12f, 4.0f);

    const float wDirX = cosf_det(windAzimuthRad), wDirZ = sinf_det(windAzimuthRad);

    double totalPvKwh = 0.0;
    double sumVent = 0.0;
    double sumComfort = 0.0;
    double sumOverlap = 0.0;

    for (int32_t i = 0; i < n; ++i) {
        const float areaM2 = maxf(4.0f, bldW[i] * bldD[i]);
        // 55% effective roof area * 0.16 kWp/m2 * ~1420 equatorial full-sun hours/yr
        const float kwp = areaM2 * 0.55f * 0.16f;
        totalPvKwh += static_cast<double>(kwp) * 1420.0;

        float maxShade = 0.0f;
        float windBlocked = 0.0f;

        for (int32_t j = 0; j < n; ++j) {
            if (i == j) continue;
            const float dx = bldCx[j] - bldCx[i];
            const float dz = bldCz[j] - bldCz[i];
            const float dist2 = dx * dx + dz * dz;
            if (dist2 > 85.0f * 85.0f) continue;

            // Solar shadow overlap test: does neighbor j lie sunward and cast shadow onto i?
            if (outSolarAltDeg > 2.0f && bldHeight[j] > 2.0f) {
                const float alongSun = dx * sDirX + dz * sDirZ;
                if (alongSun > 1.0f) {
                    const float shadowLen = bldHeight[j] / tanAlt;
                    if (alongSun < shadowLen + bldW[i] * 0.5f) {
                        const float perpDist = absf(-dx * sDirZ + dz * sDirX);
                        const float coverSpan = (bldW[i] + bldW[j]) * 0.5f;
                        if (perpDist < coverSpan) {
                            const float frac = clampf(1.0f - perpDist / coverSpan, 0.0f, 1.0f);
                            if (frac > maxShade) maxShade = frac;
                        }
                    }
                }
            }

            // Upwind aerodynamic wake obstruction test along windAzimuthRad
            const float upwindProj = -(dx * wDirX + dz * wDirZ);
            if (upwindProj > 1.5f && upwindProj < bldHeight[j] * 5.0f + 12.0f) {
                const float wakePerp = absf(-dx * wDirZ + dz * wDirX);
                const float span = (bldW[i] + bldD[j]) * 0.5f + 2.0f;
                if (wakePerp < span) {
                    windBlocked += clampf((1.0f - upwindProj / (bldHeight[j] * 5.0f + 14.0f)) * 0.55f, 0.0f, 0.70f);
                }
            }
        }

        const float ventScore = clampf(95.0f - windBlocked * 65.0f, 15.0f, 100.0f);
        // Tropical cooling bonus from mutual afternoon shade (reduces heat load slightly)
        const float comfort = clampf(100.0f - bldHeatScore[i] * 0.45f + maxShade * 12.0f + (ventScore - 50.0f) * 0.25f, 10.0f, 100.0f);

        outShadowOverlapRatio[i] = maxShade;
        outCrossVentScore[i] = ventScore;
        outNetThermalComfort[i] = comfort;

        sumOverlap += static_cast<double>(maxShade);
        sumVent += static_cast<double>(ventScore);
        sumComfort += static_cast<double>(comfort);
    }

    outAnnualPvKwh = static_cast<float>(totalPvKwh);
    outCo2SavedTons = static_cast<float>((totalPvKwh * 0.85) / 1000.0);
    const float meanVent = static_cast<float>(sumVent / static_cast<double>(n));
    const float meanComfort = static_cast<float>(sumComfort / static_cast<double>(n));
    const float meanShade = static_cast<float>(sumOverlap / static_cast<double>(n));
    outWindCorridorPermeability = clampf(meanVent / 100.0f, 0.1f, 1.0f);

    const float greenComp = clampf(cityMeanKdhPct * 1.4f, 0.0f, 100.0f);
    const float solarComp = clampf((1.0f - meanShade * 0.65f) * 95.0f, 20.0f, 100.0f);
    outCityScore = clampf(
        greenComp * 0.30f + walkabilityScore * 0.25f + meanComfort * 0.25f + meanVent * 0.10f + solarComp * 0.10f,
        5.0f, 100.0f
    );
    return outCityScore;
}

} // namespace arscity::analysis
