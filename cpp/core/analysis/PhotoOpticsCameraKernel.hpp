#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::analysis {

/**
 * Pure freestanding C++20 Full-Frame Optical Camera, Depth-of-Field & Architectural Photo Composition Kernel.
 * Converts real-world focal lengths (24mm / 35mm / 50mm / 85mm on 36x24mm sensor) into vertical FOV,
 * solves hyperfocal & near/far Depth-of-Field bounds, computes Rule-of-Thirds & diagonal composition grids,
 * evaluates EV100 luminance scaling, and builds sub-tile offsets for crisp 3840x2160 4K studio export.
 */
class PhotoOpticsCameraKernel {
public:
    // Optical lens outputs
    float outFovVerticalDeg = 39.6f;
    float outFovHorizontalDeg = 65.5f;
    float outAspect = 1.77778f;
    float outHyperfocalDistM = 12.0f;
    float outNearFocusM = 1.0f;
    float outFarFocusM = 100.0f;
    float outCocMm = 0.030f;
    float outEv100 = 12.0f;
    float outExposureScale = 1.0f;

    // Composition guide coordinates (NDC normalized [0..1])
    float outThirdsLines[4]{0.33333f, 0.66667f, 0.33333f, 0.66667f};
    float outVignetteStrength = 0.25f;
    int32_t outExportW = 3840;
    int32_t outExportH = 2160;
    float outSubTileOffX = 0.0f, outSubTileOffY = 0.0f, outSubTileScale = 1.0f;

    constexpr PhotoOpticsCameraKernel() noexcept = default;

    /**
     * Computes physically accurate optical FOV, hyperfocal distance, DoF, EV100 & 4K export sub-frustum
     * for lens `focalLengthMm` (e.g. 24/35/50/85), aperture `fStop`, subject focus distance `focusDistM`,
     * shutter speed, ISO, and user exposure bias EV.
     */
    void computePhotoOptics(
        float focalLengthMm,
        float fStop,
        float focusDistM,
        float viewportW,
        float viewportH,
        float exposureBiasEv,
        float vignetteStrength
    ) noexcept;

    /**
     * Configures high-res 4K tiled export viewport crop `[0..tileCols*tileRows)` safely below max GPU texture limits.
     */
    int32_t compute4kExportTile(int32_t tileCol, int32_t tileRow, int32_t totalCols, int32_t totalRows) noexcept;
};

} // namespace arscity::analysis
