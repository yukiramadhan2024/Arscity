#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"

namespace arscity::world {

constexpr int32_t MAX_HYDRO_VERTS = 6144;
constexpr int32_t MAX_HYDRO_INDICES = 18432;
constexpr int32_t MAX_HYDRO_CTRL = 64;
constexpr int32_t HYDRO_SUB_RANGES = 3; // 0=water surface, 1=stone embankment walls, 2=gravel/sand bank shoulder

/**
 * Pure freestanding C++20 River & Lake Water Mesh Kernel (Zero-Allocation Arena).
 * Builds smooth Frenet spline water ribbons with flow-aligned UVs & bank foam vertex colors,
 * stone river embankment walls, and concentric ripple lake water discs.
 */
class HydrologyMeshKernel {
public:
    float positions[MAX_HYDRO_VERTS * 3];
    float normals[MAX_HYDRO_VERTS * 3];
    float uvs[MAX_HYDRO_VERTS * 2];
    float colors[MAX_HYDRO_VERTS * 3];
    uint32_t indices[MAX_HYDRO_INDICES];

    float ctrlX[MAX_HYDRO_CTRL];
    float ctrlY[MAX_HYDRO_CTRL];
    float ctrlZ[MAX_HYDRO_CTRL];
    float ctrlWidth[MAX_HYDRO_CTRL];
    int32_t ctrlCount = 0;

    int32_t outVertCount = 0;
    int32_t outIndexCount = 0;
    int32_t rangeStart[HYDRO_SUB_RANGES]{0, 0, 0};
    int32_t rangeCount[HYDRO_SUB_RANGES]{0, 0, 0};

    constexpr HydrologyMeshKernel() noexcept = default;

    void reset() noexcept;
    void resetControlPoints() noexcept { ctrlCount = 0; }
    int32_t addControlPoint(float x, float y, float z, float width) noexcept;

    /**
     * Generates a curved spline river water surface (Range 0), twin stone embankments (Range 1),
     * and shoreline gravel shoulders (Range 2) across `segs` longitudinal subdivisions.
     */
    int32_t buildRiverRibbon(
        int32_t segs,
        float waterOffsetY,
        float bankDepth,
        const arscity::terrain::TerrainKernel* terrain
    ) noexcept;

    /**
     * Generates a concentric radial lake water disc with subtle shoreline vertex-color ripple fade
     * and planar UVs matching RiverManager.createLakeWaterMesh.
     */
    int32_t buildLakeWaterDisc(
        float radiusX,
        float radiusZ,
        float thickness,
        int32_t radialSegs,
        int32_t ringSegs
    ) noexcept;

private:
    int32_t pushVertex(
        float px, float py, float pz,
        float nx, float ny, float nz,
        float u, float v,
        float r, float g, float b
    ) noexcept;
    void pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept;
};

} // namespace arscity::world
