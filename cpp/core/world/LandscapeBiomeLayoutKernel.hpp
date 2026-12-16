#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::world {

constexpr int32_t MAX_BIOME_PROPS = 1024;
constexpr int32_t MAX_EXCL_ROADS = 512;
constexpr int32_t MAX_EXCL_OBBS = 512;

enum FloraBiomeSpecies : int32_t {
    SPECIES_COCONUT_PALM  = 0, // Beach 0.25..1.65m, slope < 20 deg, minSpacing >= 8.5m, water-leaning yaw
    SPECIES_RAIN_TREE     = 1, // Lowland 1.65..14.0m
    SPECIES_TABEBUIA      = 2, // Lowland accent
    SPECIES_HIGHLAND_PINE = 3, // Mountain 14.0..42.0m, 6..33 deg slope, minSpacing >= 9.5m, scale 0.85..1.25
};

/**
 * Pure freestanding C++20 Blue-Noise Ecological Biome Flora Scatter & Terrain-Resnap Kernel.
 * Computes slope-graded elevation zones, down-slope coastal lean angles for coconut palms,
 * strict exclusion masking (water < 0.25m, cliff > 34 deg, road corridor + 2.2m, building OBBs),
 * minimum species spacing guards (8.5m palm / 9.5m highland pine), and batch ground resnapping.
 */
class LandscapeBiomeLayoutKernel {
public:
    // Exclusion Road Segments
    float roadAx[MAX_EXCL_ROADS], roadAz[MAX_EXCL_ROADS];
    float roadBx[MAX_EXCL_ROADS], roadBz[MAX_EXCL_ROADS];
    float roadHalfW[MAX_EXCL_ROADS];
    int32_t roadCount = 0;

    // Exclusion Building OBBs
    float obbCx[MAX_EXCL_OBBS], obbCz[MAX_EXCL_OBBS];
    float obbHalfW[MAX_EXCL_OBBS], obbHalfD[MAX_EXCL_OBBS];
    float obbYaw[MAX_EXCL_OBBS];
    int32_t obbCount = 0;

    // Emitted Props Table
    float propX[MAX_BIOME_PROPS], propY[MAX_BIOME_PROPS], propZ[MAX_BIOME_PROPS];
    float propYaw[MAX_BIOME_PROPS], propScale[MAX_BIOME_PROPS];
    int32_t propSpecies[MAX_BIOME_PROPS];
    int32_t propCount = 0;

    constexpr LandscapeBiomeLayoutKernel() noexcept = default;

    void reset() noexcept;

    int32_t addExclusionRoad(float ax, float az, float bx, float bz, float halfW) noexcept;
    int32_t addExclusionObb(float cx, float cz, float halfW, float halfD, float yaw) noexcept;

    /**
     * Scatters biome flora inside XZ region `[minX..maxX] x [minZ..maxZ]` up to `maxTrees`.
     * Returns newly generated total `propCount`.
     */
    int32_t scatterBiomeFloraInRegion(
        const arscity::terrain::TerrainKernel* terrain,
        float minX, float maxX, float minZ, float maxZ,
        int32_t maxTrees, uint32_t seed
    ) noexcept;

    /**
     * Updates `propY[i]` for `[0..propCount)` directly against `terrain->getHeightAt(propX[i], propZ[i])`.
     */
    int32_t resnapPropsToTerrain(const arscity::terrain::TerrainKernel* terrain) noexcept;

private:
    bool isExcluded(float x, float z) const noexcept;
};

} // namespace arscity::world
