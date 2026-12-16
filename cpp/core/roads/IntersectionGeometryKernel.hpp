#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::roads {

constexpr int32_t MAX_JUNC_VERTS = 4096;
constexpr int32_t MAX_JUNC_INDICES = 12288;
constexpr int32_t MAX_JUNC_ARMS = 16;

struct JunctionArmInput {
    float dirX;
    float dirZ;
    float width;
    float angle;
};

/**
 * Pure C++20 Road Intersection, Cul-De-Sac & Crosswalk Geometry Kernel (Zero-Allocation Arena).
 * Builds star-shaped multi-ring / Ear-Clipped junction asphalt decks with smooth quadratic Bezier
 * corner fillets, outer obtuse corner arcs, cul-de-sac turnaround sub-meshes, and crosswalk stripes.
 */
class IntersectionGeometryKernel {
public:
    float positions[MAX_JUNC_VERTS * 3];
    float normals[MAX_JUNC_VERTS * 3];
    float uvs[MAX_JUNC_VERTS * 2];
    uint32_t indices[MAX_JUNC_INDICES];

    JunctionArmInput arms[MAX_JUNC_ARMS];
    int32_t armCount = 0;

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[4]{0, 0, 0, 0};
    int32_t rangeCount[4]{0, 0, 0, 0};

    constexpr IntersectionGeometryKernel() noexcept = default;

    void reset() noexcept;
    void resetArms() noexcept { armCount = 0; }
    int32_t addArm(float dirX, float dirZ, float width, float angle) noexcept;

    int32_t buildJunctionDeck(float cx, float cz, float asphaltY) noexcept;
    void applyUniformDeckHeight(float asphaltY) noexcept;

    int32_t buildCulDeSacGeometry(
        float cx, float cz, float asphaltY,
        float roadDirX, float roadDirZ,
        float roadWidth, float asphaltRadius, float outerRadius,
        float sidewalkStep, int32_t arcSegs,
        const arscity::terrain::TerrainKernel* terrain
    ) noexcept;

    int32_t buildCrosswalkStripes(
        float cx, float cz, float stripeY,
        float radiusOffset, float stripeWidth, float stripeLen
    ) noexcept;

private:
    int32_t pushVertex(float x, float y, float z, float nx, float ny, float nz, float u, float v) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    int32_t earClipXZ(const float* px, const float* pz, int32_t n, int32_t* outTris, int32_t maxTris) noexcept;
};

} // namespace arscity::roads
