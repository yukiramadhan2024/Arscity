#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_CAD_VERTS = 8192;
constexpr int32_t MAX_CAD_INDICES = 24576;
constexpr int32_t MAX_CAD_POLY = 64;
constexpr int32_t CAD_SUB_RANGES = 4; // 0=walls, 1=roof, 2=terrace/columns, 3=glazing/frames

/**
 * Pure freestanding C++20 Custom Building CAD Studio Kernel (Zero-Allocation Arena).
 * Supports arbitrary convex/concave 2D footprint polygons via robust Ear-Clipping,
 * multi-wing composite pitched roofs, recessed corner columns, and perimeter terraces.
 */
class CustomCadGeometryKernel {
public:
    float positions[MAX_CAD_VERTS * 3];
    float normals[MAX_CAD_VERTS * 3];
    float uvs[MAX_CAD_VERTS * 2];
    float colors[MAX_CAD_VERTS * 3];
    uint32_t indices[MAX_CAD_INDICES];

    float polyX[MAX_CAD_POLY];
    float polyZ[MAX_CAD_POLY];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[CAD_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[CAD_SUB_RANGES]{0, 0, 0, 0};

    constexpr CustomCadGeometryKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Extrudes custom concave/convex polygon `[0..polyVerts)` into exterior facade walls (Range 0),
     * inset interior ceiling/floor slabs (>= 0.18m pullback, Range 2), corner structural columns,
     * and optional recessed window bays along edges >= 2.2m (Range 3).
     */
    int32_t buildCustomFloorVolume(
        int32_t polyVerts,
        float baseY,
        float height,
        float wallThick,
        int32_t includeOpenings
    ) noexcept;

    /**
     * Generates flush-joined multi-wing pitched gable or hipped roofs + timber deck terrace
     * for L-shaped / T-shaped Custom CAD buildings cleanly without seam gaps.
     */
    int32_t buildCompositeWingRoof(
        float mainW, float mainD,
        float wingW, float wingD,
        float wingOffsetX, float wingOffsetZ,
        float baseY, float roofH,
        int32_t isGable
    ) noexcept;

private:
    int32_t pushVertex(
        float px, float py, float pz, float nx, float ny, float nz,
        float u, float v, float r, float g, float b
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    void appendBox(
        float w, float h, float d, float cx, float cy, float cz,
        float ry, float uvScale, int32_t applyAO, float aoMinY, float aoFadeH, float aoDark, uint32_t hex
    ) noexcept;
    void appendFrustum(float bw, float bl, float tw, float tl, float cx, float y0, float cz, float h, uint32_t hex) noexcept;
    int32_t earClipXZ(const float* px, const float* pz, int32_t n, int32_t* outTris, int32_t maxTris) noexcept;
};

} // namespace arscity::buildings
