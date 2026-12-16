#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::roads {

constexpr int32_t MAX_BRIDGE_VERTS = 6144;
constexpr int32_t MAX_BRIDGE_INDICES = 18432;
constexpr int32_t MAX_BRIDGE_SAMPLES = 256;
constexpr int32_t BRIDGE_SUB_RANGES = 3; // 0=box girder/deck, 1=cylindrical piers, 2=barriers/railings

/**
 * Pure freestanding C++20 Bridge & Viaduct Superstructure Mesh Kernel.
 * Evaluates parabolic concrete box girders, terrain-anchored cylindrical piers,
 * Jersey edge barriers, and steel guardrails with valid world-scale UVs (zero black normalMaps).
 */
class BridgeViaductMeshKernel {
public:
    float positions[MAX_BRIDGE_VERTS * 3];
    float normals[MAX_BRIDGE_VERTS * 3];
    float uvs[MAX_BRIDGE_VERTS * 2];
    float colors[MAX_BRIDGE_VERTS * 3];
    uint32_t indices[MAX_BRIDGE_INDICES];

    // Bridge deck centerline samples
    float sampleX[MAX_BRIDGE_SAMPLES];
    float sampleY[MAX_BRIDGE_SAMPLES];
    float sampleZ[MAX_BRIDGE_SAMPLES];
    float sampleNormX[MAX_BRIDGE_SAMPLES];
    float sampleNormZ[MAX_BRIDGE_SAMPLES];
    float sampleDist[MAX_BRIDGE_SAMPLES];
    uint8_t sampleIsBridge[MAX_BRIDGE_SAMPLES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t outPierCount = 0;
    int32_t rangeStart[BRIDGE_SUB_RANGES]{0, 0, 0};
    int32_t rangeCount[BRIDGE_SUB_RANGES]{0, 0, 0};

    constexpr BridgeViaductMeshKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates concrete viaduct box girder beneath deck, cylindrical concrete piers grounded to
     * `terrain.getHeightAt - 2.5m` (or `-6.0m` fallback), and twin Jersey barriers + top rails.
     */
    int32_t buildBridgeSuperstructure(
        int32_t sampleCount,
        float halfTotalWidth,
        float deckThick,
        float girderDepth,
        float pierSpacingM,
        const arscity::terrain::TerrainKernel* terrain
    ) noexcept;

private:
    int32_t pushVertex(
        float px, float py, float pz, float nx, float ny, float nz,
        float u, float v, float r, float g, float b
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
};

} // namespace arscity::roads
