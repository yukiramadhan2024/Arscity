#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_TECT_VERTS = 6144;
constexpr int32_t MAX_TECT_INDICES = 18432;
constexpr int32_t TECT_SUB_RANGES = 3; // 0=primary structural/stone, 1=secondary timber/louver, 2=metal/accent

/**
 * Pure freestanding C++20 Architectural Tectonic Component Kernel.
 * Generates Nusantara breeze-block roster screens, cantilevered brise-soleil canopies,
 * stone foundation plinths + entrance steps with Contact AO, modular paving walkways,
 * and exposed timber Joglo roof trusses + tiered Mustaka finials.
 */
class TectonicComponentKernel {
public:
    float positions[MAX_TECT_VERTS * 3];
    float normals[MAX_TECT_VERTS * 3];
    float uvs[MAX_TECT_VERTS * 2];
    float colors[MAX_TECT_VERTS * 3];
    uint32_t indices[MAX_TECT_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[TECT_SUB_RANGES]{0, 0, 0};
    int32_t rangeCount[TECT_SUB_RANGES]{0, 0, 0};

    constexpr TectonicComponentKernel() noexcept = default;

    void reset() noexcept;

    int32_t buildBreezeBlockRoster(
        float width, float height, float depth,
        int32_t cols, int32_t rows, int32_t patternType
    ) noexcept;

    int32_t buildBriseSoleilCanopy(
        float width, float projDepth, float baseY,
        int32_t bladeCount, float bladeAngleRad
    ) noexcept;

    int32_t buildFoundationPlinthWithSteps(
        float width, float depth, float plinthH,
        float stepWidth, int32_t stepCount
    ) noexcept;

    int32_t buildEntranceWalkway(
        float width, float length, float slabH, float paverPitch
    ) noexcept;

    int32_t buildRoofTrussAndMustaka(
        float spanW, float roofH, float baseY, int32_t trussCount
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
        float rx, float ry, float rz,
        float uvScale,
        int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening,
        uint32_t hexColor
    ) noexcept;

    void appendCylinder(
        float rTop, float rBot, float h, int32_t segs,
        float cx, float cy, float cz,
        uint32_t hexColor
    ) noexcept;
};

} // namespace arscity::buildings
