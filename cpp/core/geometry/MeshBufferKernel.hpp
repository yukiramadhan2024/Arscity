#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::geometry {

constexpr int32_t MAX_MESH_VERTS = 32768;
constexpr int32_t MAX_MESH_INDICES = 98304;

/**
 * Pure C++20 Mesh Buffer Kernel (Zero-Allocation Flat Arena).
 * Accelerates procedural Contact AO vertex color darkening, batch 4x4 matrix
 * position/normal transformations, and indexed/non-indexed vertex normal generation
 * directly over Float32Array / Uint32Array views.
 */
class MeshBufferKernel {
public:
    float positions[MAX_MESH_VERTS * 3];
    float normals[MAX_MESH_VERTS * 3];
    float colors[MAX_MESH_VERTS * 3];
    uint32_t indices[MAX_MESH_INDICES];
    float mat16[16];

    constexpr MeshBufferKernel() noexcept = default;

    void applyContactAOVertexColors(
        int32_t vertCount,
        float minY,
        float fadeH,
        float baseAO,
        int32_t hasTopBand,
        float topY,
        float topFadeH
    ) noexcept;

    void transformPositionsAndNormals(
        int32_t vertCount,
        int32_t hasNormals
    ) noexcept;

    void computeTriangleVertexNormals(
        int32_t vertCount,
        int32_t indexCount
    ) noexcept;
};

} // namespace arscity::geometry
