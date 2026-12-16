#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_CW_VERTS = 6144;
constexpr int32_t MAX_CW_INDICES = 18432;
constexpr int32_t CW_SUB_RANGES = 4; // 0=aluminum_mullions, 1=spandrel_panels, 2=day_glass, 3=warm_night_windows

/**
 * Pure freestanding C++20 Multi-Story Modern Curtain-Wall & Architectural Facade Kernel.
 * Builds perimeter mullion grid, recessed dark spandrel bands, floor slab edge trims,
 * cantilevered Juliet balconies, ground-floor canopies, and deterministic room-lit
 * warm Kelvin windows (2700K-3000K, strictly zero cyan neon) across 4 sub-ranges.
 */
class CurtainWallGlazingKernel {
public:
    float positions[MAX_CW_VERTS * 3];
    float normals[MAX_CW_VERTS * 3];
    float uvs[MAX_CW_VERTS * 2];
    float colors[MAX_CW_VERTS * 3];
    uint32_t indices[MAX_CW_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t outPaneCount = 0;
    int32_t rangeStart[CW_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[CW_SUB_RANGES]{0, 0, 0, 0};

    constexpr CurtainWallGlazingKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Generates full multi-story curtain-wall facade wrap around `(width x depth x floors * floorH)`.
     * Returns total triangle index count.
     */
    int32_t buildCurtainWallFacade(
        float width,
        float depth,
        int32_t floors,
        float floorH,
        float nightLitRatio,
        int32_t includeBalconies,
        uint32_t seed
    ) noexcept;

private:
    struct FacadeOp {
        float w, h, d;
        float cx, cy, cz;
        uint8_t range;
        uint32_t rgbHex;
    };

    static constexpr int32_t MAX_CW_OPS = 256;
    FacadeOp ops[MAX_CW_OPS];
    int32_t opCount = 0;

    void queueBox(float w, float h, float d, float cx, float cy, float cz, uint8_t range, uint32_t rgbHex) noexcept;
    void emitBox(const FacadeOp& op) noexcept;
};

} // namespace arscity::buildings
