#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_FACADE_VERTS = 16384;
constexpr int32_t MAX_FACADE_INDICES = 49152;
constexpr int32_t MAX_POLY_PTS = 128;

/**
 * Pure C++20 Architectural Facade & Tectonic Extrusion Kernel (Zero-Allocation Arena).
 * Generates custom polygon extrusions (Ear-Clipping), multi-story recessed fenestration grids,
 * Nusantara secondary-skin louver screens, cantilevered balconies/railings, and Soko Guru column grids.
 */
class FacadeTectonicKernel {
public:
    float positions[MAX_FACADE_VERTS * 3];
    float normals[MAX_FACADE_VERTS * 3];
    float uvs[MAX_FACADE_VERTS * 2];
    float colors[MAX_FACADE_VERTS * 3];
    uint32_t indices[MAX_FACADE_INDICES];

    float polyX[MAX_POLY_PTS];
    float polyZ[MAX_POLY_PTS];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[4]{0, 0, 0, 0};
    int32_t rangeCount[4]{0, 0, 0, 0};

    constexpr FacadeTectonicKernel() noexcept = default;

    void reset() noexcept;

    int32_t extrudeFootprintPolygon(
        int32_t vertCount,
        float baseY,
        float height,
        float uvScale,
        int32_t applyContactAO,
        float aoDarkening
    ) noexcept;

    int32_t buildFenestrationGrid(
        float wallW,
        float baseY,
        int32_t floorCount,
        float floorH,
        float winW,
        float winH,
        float sillH,
        float baySpacing,
        float wallHalfDepth,
        float recessDepth
    ) noexcept;

    int32_t buildSecondarySkinLouvers(
        float wallW,
        float baseY,
        float totalH,
        float louverSpacing,
        float bladeW,
        float bladeD,
        float wallOffsetZ
    ) noexcept;

    int32_t buildBalconyAndRailing(
        float width,
        float depth,
        float baseY,
        float railH,
        float postSpacing
    ) noexcept;

    int32_t buildColumnGrid(
        float width,
        float length,
        float baseY,
        float height,
        float colSize,
        int32_t nx,
        int32_t nz
    ) noexcept;

private:
    int32_t pushVertex(float x, float y, float z, float nx, float ny, float nz, float u, float v, float r, float g, float b) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    void pushBox(
        float w, float h, float d,
        float cx, float cy, float cz,
        float uvScale, float aoMinY, float aoFadeH, float aoDarkening
    ) noexcept;
    int32_t earClipPolygon(const float* px, const float* pz, int32_t n, int32_t* outTris, int32_t maxTris) noexcept;
};

} // namespace arscity::buildings
