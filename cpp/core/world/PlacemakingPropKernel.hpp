#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::world {

constexpr int32_t MAX_PLACE_VERTS = 8192;
constexpr int32_t MAX_PLACE_INDICES = 24576;
constexpr int32_t PLACE_SUB_RANGES = 3; // 0=stone/masonry, 1=wood/teak/roof, 2=foliage/water/accent

enum PlacemakingPropCode : int32_t {
    PLACE_PENDOPO_GAZEBO    = 0,
    PLACE_FOUNTAIN_PLAZA    = 1,
    PLACE_TIMBER_BRIDGE     = 2,
    PLACE_BOUGAIN_PERGOLA   = 3,
    PLACE_CANDI_BENTAR_GATE = 4,
    PLACE_TUGU_MONUMENT     = 5,
    PLACE_AMPHITHEATER      = 6,
    PLACE_BAMBOO_GROVE      = 7,
    PLACE_BANYAN_HERITAGE   = 8,
    PLACE_PLAZA_LANTERN     = 9,
};

/**
 * Pure freestanding C++20 Nusantara Placemaking & Urban Landmark Geometry Kernel.
 * Generates 10 architectural park, fountain, gate, bridge & heritage landmark assets
 * grounded strictly at min.y == 0.000m across 3 batched material sub-ranges.
 */
class PlacemakingPropKernel {
public:
    float positions[MAX_PLACE_VERTS * 3];
    float normals[MAX_PLACE_VERTS * 3];
    float uvs[MAX_PLACE_VERTS * 2];
    float colors[MAX_PLACE_VERTS * 3];
    uint32_t indices[MAX_PLACE_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[PLACE_SUB_RANGES]{0, 0, 0};
    int32_t rangeCount[PLACE_SUB_RANGES]{0, 0, 0};

    constexpr PlacemakingPropKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates geometry for `propCode` (0..9) scaled by `scale`, strictly shifted
     * so bottom vertices touch local Y = 0.000m cleanly.
     */
    int32_t buildPlacemakingLandmark(int32_t propCode, float scale) noexcept;

private:
    int32_t pushVertex(
        float px, float py, float pz, float nx, float ny, float nz,
        float u, float v, float r, float g, float b
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;

    void appendBox(
        float w, float h, float d, float cx, float cy, float cz,
        float rx, float ry, float rz, float uvScale, uint32_t hex, int32_t applyAO = 0
    ) noexcept;
    void appendCylinder(
        float rt, float rb, float h, int32_t segs,
        float cx, float cy, float cz, uint32_t hex
    ) noexcept;
    void appendSphere(
        float r, int32_t wSegs, int32_t hSegs,
        float sx, float sy, float sz,
        float cx, float cy, float cz, uint32_t hex
    ) noexcept;
    void groundAlignMinY() noexcept;
};

} // namespace arscity::world
