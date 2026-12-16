#include "core/spatial/SpatialCullingBatchKernel.hpp"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::spatial {

using namespace arscity::math;

void SpatialCullingBatchKernel::extractFrustumPlanes() noexcept {
    // Column-major 4x4 ViewProjection matrix -> 6 Gribb-Hartmann planes (Left, Right, Bottom, Top, Near, Far)
    const float* m = viewProjMatrix;
    const float raw[6][4] = {
        {m[3] + m[0], m[7] + m[4], m[11] + m[8],  m[15] + m[12]}, // Left
        {m[3] - m[0], m[7] - m[4], m[11] - m[8],  m[15] - m[12]}, // Right
        {m[3] + m[1], m[7] + m[5], m[11] + m[9],  m[15] + m[13]}, // Bottom
        {m[3] - m[1], m[7] - m[5], m[11] - m[9],  m[15] - m[13]}, // Top
        {m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]}, // Near
        {m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]}, // Far
    };
    for (int p = 0; p < 6; ++p) {
        const float len = sqrtf_fast(raw[p][0] * raw[p][0] + raw[p][1] * raw[p][1] + raw[p][2] * raw[p][2]);
        const float inv = (len > 1e-6f) ? (1.0f / len) : 1.0f;
        frustumPlanes[p * 4 + 0] = raw[p][0] * inv;
        frustumPlanes[p * 4 + 1] = raw[p][1] * inv;
        frustumPlanes[p * 4 + 2] = raw[p][2] * inv;
        frustumPlanes[p * 4 + 3] = raw[p][3] * inv;
    }
}

int32_t SpatialCullingBatchKernel::composeTRSAndCullBatch(
    int32_t count,
    float camX, float camY, float camZ,
    float maxDist, float nearBypassDist, float defaultRadius
) noexcept {
    const int32_t n = maxi(0, mini(MAX_BATCH_INSTANCES, count));
    const float maxDistSq = maxDist * maxDist;
    const float nearSq = nearBypassDist * nearBypassDist;
    outVisibleCount = 0;

    for (int32_t i = 0; i < n; ++i) {
        const float px = posX[i];
        const float py = posY[i];
        const float pz = posZ[i];
        const float sx = scaleXYZ[i * 3 + 0];
        const float sy = scaleXYZ[i * 3 + 1];
        const float sz = scaleXYZ[i * 3 + 2];
        const float r = (radii[i] > 0.05f) ? radii[i] : defaultRadius;

        const float yAngle = yaw[i];
        const float c = cosf_det(yAngle);
        const float s = sinf_det(yAngle);

        // Column-major Y-rotation + Scale + Translation matrix matching Three.js Matrix4.elements
        float* mat = &outMatrices[i * 16];
        mat[0]  =  c * sx; mat[1]  = 0.0f; mat[2]  = -s * sx; mat[3]  = 0.0f;
        mat[4]  =  0.0f;   mat[5]  = sy;   mat[6]  =  0.0f;   mat[7]  = 0.0f;
        mat[8]  =  s * sz; mat[9]  = 0.0f; mat[10] =  c * sz; mat[11] = 0.0f;
        mat[12] =  px;     mat[13] = py;   mat[14] =  pz;     mat[15] = 1.0f;

        const float dx = px - camX;
        const float dy = py - camY;
        const float dz = pz - camZ;
        const float distSq = dx * dx + dy * dy + dz * dz;

        uint8_t vis = (distSq <= maxDistSq) ? 1 : 0;
        if (vis && distSq >= nearSq) {
#if defined(__wasm_simd128__)
            const v128_t pt = wasm_f32x4_make(px, py, pz, 1.0f);
            for (int p = 0; p < 6; ++p) {
                const v128_t pl = wasm_v128_load(&frustumPlanes[p * 4]);
                const v128_t prod = wasm_f32x4_mul(pl, pt);
                const v128_t hi = wasm_i64x2_shuffle(prod, prod, 1, 1);
                const v128_t sum2 = wasm_f32x4_add(prod, hi);
                const v128_t shuf = wasm_i32x4_shuffle(sum2, sum2, 1, 0, 0, 0);
                const v128_t dot4 = wasm_f32x4_add(sum2, shuf);
                const float signedDist = wasm_f32x4_extract_lane(dot4, 0);
                if (signedDist < -r) {
                    vis = 0;
                    break;
                }
            }
#else
            for (int p = 0; p < 6; ++p) {
                const float signedDist = frustumPlanes[p * 4 + 0] * px +
                                         frustumPlanes[p * 4 + 1] * py +
                                         frustumPlanes[p * 4 + 2] * pz +
                                         frustumPlanes[p * 4 + 3];
                if (signedDist < -r) {
                    vis = 0;
                    break;
                }
            }
#endif
        }

        outVisibleMask[i] = vis;
        if (distSq < nearSq) outLodTier[i] = 0;
        else if (distSq < (maxDistSq * 0.25f)) outLodTier[i] = 1;
        else outLodTier[i] = 2;

        if (vis) {
            outVisibleIndices[outVisibleCount++] = i;
        }
    }

    return outVisibleCount;
}

int32_t SpatialCullingBatchKernel::classifyHybridBuildingVisibility(
    int32_t count,
    float camX, float camZ,
    float interiorCutoffM,
    float nearFrustumBypassM,
    int32_t xRayActive,
    int32_t activeIndoorIdx
) noexcept {
    const int32_t n = maxi(0, mini(MAX_BATCH_INSTANCES, count));
    const float intSq = interiorCutoffM * interiorCutoffM;
    const float nearSq = nearFrustumBypassM * nearFrustumBypassM;
    int32_t interiorVisibleCount = 0;

    for (int32_t i = 0; i < n; ++i) {
        const float dx = posX[i] - camX;
        const float dz = posZ[i] - camZ;
        const float distSqXZ = dx * dx + dz * dz;

        outVisibleMask[i] = 1; // Exterior shells remain visible out to far = 4500m in FP mode
        const uint8_t intVis = (xRayActive || i == activeIndoorIdx || distSqXZ < intSq) ? 1 : 0;
        outInteriorMask[i] = intVis;
        outFrustumCulledMask[i] = (distSqXZ < nearSq) ? 0 : 1;
        if (intVis) interiorVisibleCount++;
    }
    return interiorVisibleCount;
}

} // namespace arscity::spatial
