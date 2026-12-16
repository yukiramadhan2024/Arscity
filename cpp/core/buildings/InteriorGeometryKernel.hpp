#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_INT_VERTS = 8192;
constexpr int32_t MAX_INT_INDICES = 24576;
constexpr int32_t INT_SUB_RANGES = 4; // 0=floor/treads, 1=walls/baseboard, 2=ceiling/stringer, 3=wood/handrail

/**
 * Pure freestanding C++20 Procedural Building Interior & Staircase Geometry Kernel.
 * Generates Z-fighting-safe inset room shells (>= 0.18m pullback), split partition walls
 * with walkable doorway portals & teak skirting, multi-flight staircases, and Japandi slat screens.
 */
class InteriorGeometryKernel {
public:
    float positions[MAX_INT_VERTS * 3];
    float normals[MAX_INT_VERTS * 3];
    float uvs[MAX_INT_VERTS * 2];
    float colors[MAX_INT_VERTS * 3];
    uint32_t indices[MAX_INT_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[INT_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[INT_SUB_RANGES]{0, 0, 0, 0};

    constexpr InteriorGeometryKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates a 3D inset room shell (minimum inset clamped >= 0.18m per side)
     * with honed terrazzo floor slab, perimeter plaster walls, teak skirting, and cove ceiling.
     */
    int32_t buildRoomShell(
        float width, float depth, float floorY, float height,
        float wallInset, float slabThick, int32_t includeCoveCeiling
    ) noexcept;

    /**
     * Generates an interior partition wall split around an optional portal doorway
     * (doorW <= 0 emits solid wall + baseboard skirting in 2 batched sub-ranges).
     */
    int32_t buildPartitionWallWithPortal(
        float length, float baseY, float height, float thickness,
        float doorCenterRatio, float doorW, float doorH
    ) noexcept;

    /**
     * Generates an architectural staircase flight (or L-shaped split flight with intermediate landing)
     * with recessed risers, bullnose treads, twin stringer beams, balusters, and sloped handrail.
     */
    int32_t buildStaircaseFlight(
        float flightW, float runLen, float riseH, float baseY,
        int32_t stepCount, int32_t isLShaped
    ) noexcept;

    /**
     * Generates a Japandi fluted teak slat partition screen with top and bottom mortise rails.
     */
    int32_t buildJapandiSlatDivider(
        float width, float height, float baseY,
        int32_t slatCount, float slatW, float slatD
    ) noexcept;

private:
    int32_t pushVertex(
        float px, float py, float pz,
        float nx, float ny, float nz,
        float u, float v,
        float r, float g, float b
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    void appendBox(
        float w, float h, float d,
        float cx, float cy, float cz,
        float rx, float uvScale,
        int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening,
        uint32_t tintHex
    ) noexcept;
};

} // namespace arscity::buildings
