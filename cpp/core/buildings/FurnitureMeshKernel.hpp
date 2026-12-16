#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_FURN_VERTS = 6144;
constexpr int32_t MAX_FURN_INDICES = 18432;
constexpr int32_t FURN_SUB_RANGES = 3; // 0=wood/frame, 1=fabric/cushion, 2=steel/ceramic/accent

/**
 * Pure freestanding C++20 Architectural Studio Furniture Mesh Kernel.
 * Builds 12 multi-material architectural furniture archetypes calibrated strictly
 * to rest flush on floor Y = 0.000m (zero floating/sinking) with world-scale UVs.
 */
class FurnitureMeshKernel {
public:
    float positions[MAX_FURN_VERTS * 3];
    float normals[MAX_FURN_VERTS * 3];
    float uvs[MAX_FURN_VERTS * 2];
    float colors[MAX_FURN_VERTS * 3];
    uint32_t indices[MAX_FURN_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[FURN_SUB_RANGES]{0, 0, 0};
    int32_t rangeCount[FURN_SUB_RANGES]{0, 0, 0};

    constexpr FurnitureMeshKernel() noexcept = default;

    void reset() noexcept;

    /**
     * archetypeId:
     *   0 = Japandi Bed             6 = Kitchen Island & Counter
     *   1 = Modern 3-Seat Sofa      7 = Office Workstation Desk
     *   2 = Dining / Study Table    8 = Tropical Ceiling Fan
     *   3 = Ergonomic Chair         9 = Indoor Potted Ficus/Monstera
     *   4 = Bookshelf Cabinet      10 = Architectural Floor Lamp
     *   5 = Wardrobe Closet        11 = Cafe Display Counter
     */
    int32_t buildFurnitureArchetype(int32_t archetypeId, float w, float d, float h) noexcept;

private:
    int32_t currentRangeIdx = 0;

    int32_t pushVertex(
        float px, float py, float pz,
        float nx, float ny, float nz,
        float u, float v,
        uint32_t hexColor
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;

    void appendBox(
        float w, float h, float d,
        float cx, float cy, float cz,
        float rx, float ry, float rz,
        uint32_t hexColor
    ) noexcept;

    void appendCylinder(
        float rTop, float rBot, float h, int32_t segs,
        float cx, float cy, float cz,
        float rx, float rz,
        uint32_t hexColor
    ) noexcept;

    void appendSphere(
        float r, int32_t wSegs, int32_t hSegs,
        float sx, float sy, float sz,
        float cx, float cy, float cz,
        uint32_t hexColor
    ) noexcept;

    void appendCapsule(
        float r, float len, int32_t capSegs, int32_t radSegs,
        float cx, float cy, float cz,
        float rx, float rz,
        uint32_t hexColor
    ) noexcept;

    void groundCalibrateMinY() noexcept;
};

} // namespace arscity::buildings
