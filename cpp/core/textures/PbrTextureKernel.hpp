#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::textures {

constexpr int32_t MAX_PBR_DIM = 1024;
constexpr int32_t MAX_PBR_PIXELS = MAX_PBR_DIM * MAX_PBR_DIM; // 1,048,576 pixels (up to 1024x1024)

/**
 * Pure C++20 SIMD128 PBR Texture Synthesis Kernel (Zero-Allocation Flat Arena).
 * Replaces the heavy JS pixel loops in ProceduralTextureGen:
 *   1. Multi-pass periodic 3x3 Gaussian heightfield smoothing (anti-glitter)
 *   2. Periodic 3x3 Sobel tangent-space Normal Map RGBA synthesis
 *   3. Cavity & Depth Ambient Occlusion (AO) RGBA synthesis
 *   4. Default Micro-Roughness RGBA synthesis
 *   5. Grayscale Height / Bump RGBA synthesis
 */
class PbrTextureKernel {
public:
    int32_t width = 0;
    int32_t height = 0;

    // Input/Smoothed float32 heightfields (0.0..1.0 normalized OR 0.0..255.0 when heightScale == 1.0)
    float heightIn[MAX_PBR_PIXELS];
    float heightSmoothed[MAX_PBR_PIXELS];

    // Ready-to-upload RGBA8 output buffers (4 bytes per pixel, zero-copy Uint8ClampedArray view)
    uint8_t normalRGBA[MAX_PBR_PIXELS * 4];
    uint8_t aoRGBA[MAX_PBR_PIXELS * 4];
    uint8_t roughRGBA[MAX_PBR_PIXELS * 4];
    uint8_t heightRGBA[MAX_PBR_PIXELS * 4];

    constexpr PbrTextureKernel() noexcept = default;

    /**
     * Runs `blurPasses` periodic 3x3 Gaussian blur passes on `heightIn` -> `heightSmoothed`,
     * then synthesizes Sobel tangent-space `normalRGBA`, `aoRGBA`, `roughRGBA`, and `heightRGBA`.
     *
     * @param w Texture width (<= 1024)
     * @param h Texture height (<= 1024)
     * @param normalStrength Relief strength (default 3.2)
     * @param blurPasses Periodic 3x3 Gaussian passes (default 2)
     * @param inputIs255Range 0 if heightIn is [0..1] (generate3DMaterialMaps), 1 if [0..255] (generateNormalMapFromHeight)
     */
    void synthesizePbrMaps(
        int32_t w,
        int32_t h,
        float normalStrength,
        int32_t blurPasses,
        int32_t inputIs255Range
    ) noexcept;
};

} // namespace arscity::textures
