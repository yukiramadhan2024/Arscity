#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_PREFAB_VERTS = 10240;
constexpr int32_t MAX_PREFAB_INDICES = 30720;
constexpr int32_t PREFAB_SUB_RANGES = 4; // 0=wall/masonry, 1=roof tile, 2=wood/accent/columns, 3=glass/frame

enum PrefabArchetypeCode : int32_t {
    PREFAB_MINIMALIS_TROPIS  = 0,
    PREFAB_JOGLO_PENDOPO     = 1,
    PREFAB_RUKO_MALIOBORO    = 2,
    PREFAB_VILLA_BERTINGKAT  = 3,
    PREFAB_KANTOR_PODIUM     = 4,
    PREFAB_MASJID_NUSANTARA  = 5,
    PREFAB_PASAR_RAKYAT      = 6,
    PREFAB_STASIUN_HERITAGE  = 7,
    PREFAB_SEKOLAH_COURTYARD = 8,
    PREFAB_MENARA_APARTEMEN  = 9,
};

/**
 * Pure freestanding C++20 Architectural Prefab Archetype Kernel (Zero-Allocation Arena).
 * Generates 10 complete multi-story Nusantara & modern building shells with baked
 * 0.35m foundation Contact AO darkening, roof overhangs, colonnades, balconies,
 * and clean world-scale UVs across 4 separated material ranges.
 */
class PrefabArchetypeKernel {
public:
    float positions[MAX_PREFAB_VERTS * 3];
    float normals[MAX_PREFAB_VERTS * 3];
    float uvs[MAX_PREFAB_VERTS * 2];
    float colors[MAX_PREFAB_VERTS * 3];
    uint32_t indices[MAX_PREFAB_INDICES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[PREFAB_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[PREFAB_SUB_RANGES]{0, 0, 0, 0};

    constexpr PrefabArchetypeKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Builds the complete structural shell & architectural detail ranges for `archetypeCode` (0..9).
     * Ground plinth sits cleanly at Y = 0.000m with foundation Contact AO up to Y = 0.35m.
     */
    int32_t buildPrefabArchetype(
        int32_t archetypeCode,
        float width,
        float depth,
        int32_t floors,
        float floorH
    ) noexcept;

private:
    struct BoxOp {
        float w, h, d, cx, cy, cz, rx, ry, rz, uvScale;
        int32_t rangeIdx, applyAO;
        float aoMinY, aoFadeH, aoDark;
        uint32_t hex;
    };
    struct FrustumOp {
        float bw, bl, tw, tl, y0, h, uvScale;
        int32_t rangeIdx;
        uint32_t hex;
    };
    struct CylOp {
        float rt, rb, h, cx, cy, cz;
        int32_t segs, rangeIdx;
        uint32_t hex;
    };

    static constexpr int32_t MAX_OPS_PER_ARCH = 256;
    BoxOp qBoxes[MAX_OPS_PER_ARCH];
    FrustumOp qFrusts[32];
    CylOp qCyls[64];
    int32_t boxCnt = 0;
    int32_t frustCnt = 0;
    int32_t cylCnt = 0;

    void qBox(
        float w, float h, float d, float cx, float cy, float cz,
        float rx, float ry, float rz, float uvScale, int32_t rangeIdx,
        int32_t applyAO, float aoMinY, float aoFadeH, float aoDark, uint32_t hex
    ) noexcept;
    void qFrustum(float bw, float bl, float tw, float tl, float y0, float h, int32_t rangeIdx, uint32_t hex) noexcept;
    void qCyl(float rt, float rb, float h, int32_t segs, float cx, float cy, float cz, int32_t rangeIdx, uint32_t hex) noexcept;

    int32_t pushVertex(
        float px, float py, float pz, float nx, float ny, float nz,
        float u, float v, float r, float g, float b
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    void emitBox(const BoxOp& op) noexcept;
    void emitFrustum(const FrustumOp& op) noexcept;
    void emitCyl(const CylOp& op) noexcept;
    void queueFacadeWindowGrid(
        float wallW, float wallZ, float dirZSign, float baseY, int32_t floors, float floorH,
        int32_t rangeGlass, int32_t rangeTrim
    ) noexcept;
};

} // namespace arscity::buildings
