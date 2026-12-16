#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_ROOFSUPER_VERTS = 6144;
constexpr int32_t MAX_ROOFSUPER_INDICES = 18432;
constexpr int32_t ROOFSUPER_SUB_RANGES = 4; // 0=roof_tiles, 1=ridge_caps_trim, 2=soffit_fascia_ao, 3=gable_walls_vents

enum RoofSuperStyleCode : int32_t {
    ROOFSTYLE_JOGLO_TAJUG      = 0,
    ROOFSTYLE_LIMASAN          = 1,
    ROOFSTYLE_PELANA_GABLE     = 2,
    ROOFSTYLE_MINANG_GONJONG   = 3,
    ROOFSTYLE_FLAT_PARAPET     = 4,
    ROOFSTYLE_SAWTOOTH_INDUST  = 5,
    ROOFSTYLE_BARREL_VAULT     = 6,
    ROOFSTYLE_MOSQUE_DOME      = 7,
};

/**
 * Pure freestanding C++20 Nusantara & Contemporary Roof Superstructure Mesh Kernel.
 * Generates 8 architectural roof styles with overhang underside Contact AO darkening
 * (`0.78 - 0.84`), timber fascia/bargeboards, ridge caps, ventilation louvres,
 * valid world-scale UVs, outward normals, and 4 cleanly separated material sub-ranges.
 */
class RoofSuperstructureKernel {
public:
    float positions[MAX_ROOFSUPER_VERTS * 3];
    float normals[MAX_ROOFSUPER_VERTS * 3];
    float uvs[MAX_ROOFSUPER_VERTS * 2];
    float colors[MAX_ROOFSUPER_VERTS * 3];
    uint32_t indices[MAX_ROOFSUPER_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    float outPeakY = 0.0f;
    int32_t rangeStart[ROOFSUPER_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[ROOFSUPER_SUB_RANGES]{0, 0, 0, 0};

    constexpr RoofSuperstructureKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Builds the complete roof superstructure seated at `baseY` with horizontal `overhang`.
     * Computes actual ridge height from `ridgeHeight` (or `tan(pitchDeg)` if `ridgeHeight <= 0`).
     * Returns total triangle index count.
     */
    int32_t buildRoofSuperstructure(
        int32_t roofStyleCode,
        float width,
        float depth,
        float baseY,
        float overhang,
        float pitchDeg,
        float ridgeHeight
    ) noexcept;

private:
    struct RoofTri {
        float ax, ay, az;
        float bx, by, bz;
        float cx, cy, cz;
        float uScale;
        float aoFactor;
        uint8_t range;
        uint32_t rgbHex;
    };

    static constexpr int32_t MAX_ROOF_TRIS = 4096;
    RoofTri tris[MAX_ROOF_TRIS];
    int32_t triCount = 0;

    void pushTriRaw(
        float ax, float ay, float az,
        float bx, float by, float bz,
        float cx, float cy, float cz,
        uint8_t range, uint32_t rgbHex, float aoFactor, float uScale
    ) noexcept;

    void queueQuad(
        float ax, float ay, float az,
        float bx, float by, float bz,
        float cx, float cy, float cz,
        float dx, float dy, float dz,
        uint8_t range, uint32_t rgbHex, float aoFactor = 1.0f, float uScale = 1.6f
    ) noexcept;

    void queueBox(
        float w, float h, float d,
        float ox, float oy, float oz,
        uint8_t range, uint32_t rgbHex, float aoFactor = 1.0f
    ) noexcept;

    void queueFrustumSlope(
        float bw, float bd, float tw, float td,
        float y0, float h,
        uint8_t tileRange, uint32_t tileHex,
        uint8_t trimRange, uint32_t trimHex,
        bool addUndersideAO
    ) noexcept;

    void buildJoglo(float w, float d, float baseY, float ov, float ridgeH) noexcept;
    void buildLimasan(float w, float d, float baseY, float ov, float ridgeH) noexcept;
    void buildPelanaGable(float w, float d, float baseY, float ov, float ridgeH) noexcept;
    void buildMinangGonjong(float w, float d, float baseY, float ov, float ridgeH) noexcept;
    void buildFlatParapet(float w, float d, float baseY, float ov) noexcept;
    void buildSawtooth(float w, float d, float baseY, float ov, float ridgeH) noexcept;
    void buildBarrelVault(float w, float d, float baseY, float ov, float ridgeH) noexcept;
    void buildMosqueDome(float w, float d, float baseY, float ov, float ridgeH) noexcept;
};

} // namespace arscity::buildings
