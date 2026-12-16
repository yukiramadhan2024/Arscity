#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::textures {

constexpr int32_t MAX_ATLAS_DIM = 128;
constexpr int32_t MAX_ATLAS_PIXELS = MAX_ATLAS_DIM * MAX_ATLAS_DIM;

enum ArchMaterialCode : int32_t {
    MAT_GENTENG_TERRACOTTA  = 0,
    MAT_BATU_ALAM_ANDESITE  = 1,
    MAT_ROSTER_TERRACOTTA   = 2,
    MAT_KISI_KAYU_TEAK      = 3,
    MAT_CONBLOCK_PAVING     = 4,
    MAT_BETON_EKSPOS        = 5,
    MAT_WET_ASPHALT_PUDDLE  = 6,
    MAT_TERRAZZO_INTERIOR   = 7,
};

/**
 * Pure freestanding C++20 Tileable Architectural PBR Surface Atlas Kernel.
 * Generates seamless periodic RGBA albedo, calibrated roughness [0..255], and heightfield [0..255]
 * textures for 8 Indonesian & contemporary building/urban materials.
 * Enforces dry porous matte invariants (roughness >= 0.90 / u8 >= 230 when wetnessFactor == 0)
 * and renders smooth low-frequency organic rain puddles free of high-frequency specular glitter.
 */
class ArchitecturalPbrAtlasKernel {
public:
    uint8_t outAlbedoRgba[MAX_ATLAS_PIXELS * 4];
    uint8_t outRoughnessU8[MAX_ATLAS_PIXELS];
    uint8_t outHeightU8[MAX_ATLAS_PIXELS];

    int32_t outDim = 0;
    float outMinRoughness = 1.0f;
    float outMeanRoughness = 0.92f;
    float outMaxRoughness = 1.0f;

    constexpr ArchitecturalPbrAtlasKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Synthesizes periodic tileable PBR maps of resolution `dim x dim` (`8..128`).
     * Returns total pixel count (`outDim * outDim`).
     */
    int32_t generateArchitecturalMaterial(
        int32_t matCode,
        int32_t dim,
        float wetnessFactor,
        uint32_t seed
    ) noexcept;

private:
    static float hash2dPeriodic(int32_t ix, int32_t iy, int32_t period, uint32_t seed) noexcept;
    static float valueNoisePeriodic(float u, float v, float freq, uint32_t seed) noexcept;
    static float fbmPeriodic(float u, float v, float baseFreq, int32_t octaves, uint32_t seed) noexcept;
};

} // namespace arscity::textures
