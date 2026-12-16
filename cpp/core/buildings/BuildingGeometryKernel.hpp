#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_BLD_VERTS = 16384;
constexpr int32_t MAX_BLD_INDICES = 49152;
constexpr int32_t MAX_WALL_OPENINGS = 64;
constexpr int32_t MAX_BATCH_BOXES = 512;
constexpr int32_t MAX_SUB_RANGES = 4;

struct WallOpeningDesc {
    float positionRatio;
    float width;
    float sillHeight;
    float height;
    int32_t isWindow; // 1 = window, 0 = door
};

struct BoxBatchItem {
    float w, h, d;
    float cx, cy, cz;
    float rx, ry, rz;
    float uvScale;
    int32_t rangeIdx;
    int32_t applyAO;
    float aoMinY;
    float aoFadeH;
    float aoDarkening;
};

/**
 * Pure C++20 Procedural Building, Wall & Roof Geometry Kernel (Zero-Allocation Arena).
 * Generates watertight indexed BufferGeometry (positions, normals, uvs, AO vertex colors, indices)
 * and sub-material index ranges directly into WASM linear memory for zero-copy Three.js upload.
 */
class BuildingGeometryKernel {
public:
    float positions[MAX_BLD_VERTS * 3];
    float normals[MAX_BLD_VERTS * 3];
    float uvs[MAX_BLD_VERTS * 2];
    float colors[MAX_BLD_VERTS * 3];
    uint32_t indices[MAX_BLD_INDICES];

    WallOpeningDesc wallOpenings[MAX_WALL_OPENINGS];
    BoxBatchItem boxBatch[MAX_BATCH_BOXES];

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t openingWriteCount = 0;
    int32_t boxBatchWriteCount = 0;
    int32_t rangeStart[MAX_SUB_RANGES]{0, 0, 0, 0};
    int32_t rangeCount[MAX_SUB_RANGES]{0, 0, 0, 0};

    constexpr BuildingGeometryKernel() noexcept = default;

    void reset() noexcept;
    void resetWallOpenings() noexcept { openingWriteCount = 0; }
    void resetBoxBatch() noexcept { boxBatchWriteCount = 0; }

    int32_t addWallOpening(float positionRatio, float width, float sillHeight, float height, int32_t isWindow) noexcept;

    int32_t addBoxBatchItem(
        float w, float h, float d,
        float cx, float cy, float cz,
        float rx, float ry, float rz,
        float uvScale,
        int32_t rangeIdx,
        int32_t applyAO,
        float aoMinY,
        float aoFadeH,
        float aoDarkening
    ) noexcept;

    int32_t buildBoxBatch(int32_t itemCount) noexcept;

    int32_t buildSubQuadWall(
        float length,
        float baseY,
        float height,
        float thickness,
        int32_t openingCount
    ) noexcept;

    int32_t buildRoofFrustumTier(
        float bw, float bl,
        float tw, float tl,
        float y0, float h,
        int32_t includeUnderside,
        float aoDarkening
    ) noexcept;

    /**
     * roofTypeCode:
     *   0 = Joglo (Tier 1 Emper + Tier 2 Brunjung)
     *   1 = Limasan / Hip
     *   2 = Gable / Pelana
     *   3 = Shed
     *   4 = Sawtooth
     *   5 = Arched Vault
     *   6 = Butterfly
     *   7 = OverhangContactAOSkirt
     *   8 = SimplifiedRoofCap (teethCount != 0 -> gable, else hip/limasan)
     */
    int32_t buildRoofTypology(
        int32_t roofTypeCode,
        float rw,
        float rl,
        float baseY,
        float roofH,
        int32_t teethCount,
        float aoDarkening
    ) noexcept;

private:
    int32_t pushVertex(float x, float y, float z, float nx, float ny, float nz, float u, float v, float r, float g, float b) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
    void pushQuad(
        float p0x, float p0y, float p0z, float u0, float v0,
        float p1x, float p1y, float p1z, float u1, float v1,
        float p2x, float p2y, float p2z, float u2, float v2,
        float p3x, float p3y, float p3z, float u3, float v3,
        float aoMinY, float aoFadeH, float aoDarkening
    ) noexcept;
    void emitTransformedBox(
        float w, float h, float d,
        float cx, float cy, float cz,
        float rx, float ry, float rz,
        float uvScale,
        int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening
    ) noexcept;
    void appendFrustumGeom(
        float bw, float bl, float tw, float tl,
        float y0, float h, int32_t includeUnderside, float aoDarkening
    ) noexcept;
    void computeSmoothOrFaceNormals(int32_t vertStart, int32_t indexStart, int32_t indexEnd) noexcept;
};

} // namespace arscity::buildings
