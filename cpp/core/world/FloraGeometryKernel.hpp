#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::world {

constexpr int32_t MAX_FLORA_VERTS = 8192;
constexpr int32_t MAX_FLORA_INDICES = 24576;
constexpr int32_t FLORA_SUB_RANGES = 2; // 0 = trunk/wood/coconuts, 1 = foliage/fronds

/**
 * Pure freestanding C++20 Procedural Flora Geometry Kernel (Zero-Allocation Arena).
 * Builds single-draw-call trunk & canopy meshes for Coastal Coconut Palms,
 * Highland Conifer Pines, and Tropical Shade Trees without STL or <cmath>.
 */
class FloraGeometryKernel {
public:
    float positions[MAX_FLORA_VERTS * 3];
    float normals[MAX_FLORA_VERTS * 3];
    float uvs[MAX_FLORA_VERTS * 2];
    float colors[MAX_FLORA_VERTS * 3];
    float tintMask[MAX_FLORA_VERTS];
    uint32_t indices[MAX_FLORA_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[FLORA_SUB_RANGES]{0, 0};
    int32_t rangeCount[FLORA_SUB_RANGES]{0, 0};

    constexpr FloraGeometryKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates Coastal Coconut Palm (Range 0 = curved ringed trunk + root anchor -0.25m + 5 coconuts,
     * Range 1 = 8 arching multi-segment palm fronds + crown heart).
     */
    int32_t buildCoconutPalm(float scaleRadius) noexcept;

    /**
     * Generates Highland Pine (Range 0 = straight reddish-brown trunk with -0.35m slope anchor,
     * Range 1 = 5 layered pine needle cones spanning 1.8m..8.5m with dual-tone vertex greens).
     */
    int32_t buildHighlandPine(float scaleRadius, int32_t extendSlopeRoot) noexcept;

    /**
     * Generates Multi-Branch Tropical Shade Canopy Tree (anchored at Y = 0.0m).
     */
    int32_t buildTropicalShadeTree(float scaleRadius, float totalHeight, int32_t variantId) noexcept;

private:
    struct Mat4f {
        float m[16];
    };

    static Mat4f matIdentity() noexcept;
    static Mat4f matMul(const Mat4f& a, const Mat4f& b) noexcept;
    static Mat4f matTranslate(float x, float y, float z) noexcept;
    static Mat4f matRotateX(float angle) noexcept;
    static Mat4f matRotateY(float angle) noexcept;
    static Mat4f matRotateZ(float angle) noexcept;
    static Mat4f matScale(float sx, float sy, float sz) noexcept;

    int32_t pushVertex(
        float px, float py, float pz,
        float nx, float ny, float nz,
        float u, float v,
        float cr, float cg, float cb,
        float mask
    ) noexcept;

    void pushTri(uint32_t i0, uint32_t i1, uint32_t i2) noexcept;

    void appendTransformedBox(
        float w, float h, float d,
        const Mat4f& xform,
        float cr, float cg, float cb, float mask
    ) noexcept;

    void appendTransformedCylinder(
        float radiusTop, float radiusBottom, float height, int32_t radialSegs,
        const Mat4f& xform,
        float cr, float cg, float cb, float mask
    ) noexcept;

    void appendTransformedCone(
        float radius, float height, int32_t radialSegs,
        const Mat4f& xform,
        float cr, float cg, float cb, float mask
    ) noexcept;

    void appendTransformedSphere(
        float radius, int32_t widthSegs, int32_t heightSegs,
        const Mat4f& xform,
        float cr, float cg, float cb, float mask
    ) noexcept;

    void appendTransformedTorus(
        float majorR, float minorR, int32_t radialSegs, int32_t tubularSegs,
        const Mat4f& xform,
        float cr, float cg, float cb, float mask
    ) noexcept;
};

} // namespace arscity::world
