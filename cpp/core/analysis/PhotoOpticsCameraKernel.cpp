#include "core/analysis/PhotoOpticsCameraKernel.hpp"

namespace arscity::analysis {

using namespace arscity::math;

void PhotoOpticsCameraKernel::computePhotoOptics(
    float focalLengthMm,
    float fStop,
    float focusDistM,
    float viewportW,
    float viewportH,
    float exposureBiasEv,
    float vignetteStrength
) noexcept {
    // Standard 35mm full-frame digital sensor dimensions: 36mm x 24mm
    constexpr float SENSOR_W_MM = 36.0f;
    constexpr float SENSOR_H_MM = 24.0f;

    const float fl = clampf(focalLengthMm, 14.0f, 200.0f);
    const float ap = clampf(fStop, 1.2f, 22.0f);
    const float focusM = maxf(0.5f, focusDistM);
    const float vw = maxf(160.0f, viewportW);
    const float vh = maxf(90.0f, viewportH);

    outAspect = vw / vh;
    // Vertical FOV = 2 * atan(sensorH / (2 * f))
    const float vHalfRad = atan2f_det(SENSOR_H_MM * 0.5f, fl);
    const float hHalfRad = atan2f_det((SENSOR_H_MM * 0.5f) * outAspect, fl);
    outFovVerticalDeg = (2.0f * vHalfRad) * (180.0f / PI);
    outFovHorizontalDeg = clampf((2.0f * hHalfRad) * (180.0f / PI), 8.0f, 130.0f);

    // Circle of Confusion for 35mm full-frame (0.030mm) & Hyperfocal Distance (m)
    outCocMm = 0.030f;
    const float hyperMm = (fl * fl) / (ap * outCocMm) + fl;
    outHyperfocalDistM = hyperMm * 0.001f;

    const float focusMm = focusM * 1000.0f;
    const float nearDenom = maxf(1.0f, hyperMm + (focusMm - fl));
    const float farDenom = hyperMm - (focusMm - fl);
    outNearFocusM = maxf(0.25f, (focusMm * maxf(1.0f, hyperMm - fl)) / nearDenom * 0.001f);
    outFarFocusM = (farDenom > 10.0f)
        ? clampf((focusMm * maxf(1.0f, hyperMm - fl)) / farDenom * 0.001f, outNearFocusM + 0.5f, 5000.0f)
        : 5000.0f;

    // EV bias & full-resolution 4K studio export metrics
    const float ev = clampf(exposureBiasEv, -1.0f, 1.0f);
    outEv100 = 12.0f + ev;
    outExposureScale = clampf(1.0f + 0.693f * ev + 0.240f * ev * ev, 0.45f, 2.15f);
    outVignetteStrength = clampf(vignetteStrength, 0.0f, 0.65f);

    // Canonical Rule-of-Thirds & 4K export resolution locked strictly to <= 3840x2160
    outThirdsLines[0] = 1.0f / 3.0f;
    outThirdsLines[1] = 2.0f / 3.0f;
    outThirdsLines[2] = 1.0f / 3.0f;
    outThirdsLines[3] = 2.0f / 3.0f;

    const float scale4k = minf(3840.0f / vw, 2160.0f / vh);
    outExportW = maxi(640, mini(3840, static_cast<int32_t>(floorf_fast(vw * scale4k + 0.5f))));
    outExportH = maxi(360, mini(2160, static_cast<int32_t>(floorf_fast(vh * scale4k + 0.5f))));
    (void)SENSOR_W_MM;
}

int32_t PhotoOpticsCameraKernel::compute4kExportTile(
    int32_t tileCol, int32_t tileRow,
    int32_t totalCols, int32_t totalRows
) noexcept {
    const int32_t cols = maxi(1, mini(8, totalCols));
    const int32_t rows = maxi(1, mini(8, totalRows));
    const int32_t c = maxi(0, mini(cols - 1, tileCol));
    const int32_t r = maxi(0, mini(rows - 1, tileRow));

    outSubTileScale = 1.0f / static_cast<float>(maxi(cols, rows));
    outSubTileOffX = (static_cast<float>(c) + 0.5f) / static_cast<float>(cols) * 2.0f - 1.0f;
    outSubTileOffY = (static_cast<float>(r) + 0.5f) / static_cast<float>(rows) * 2.0f - 1.0f;
    return r * cols + c;
}

} // namespace arscity::analysis
