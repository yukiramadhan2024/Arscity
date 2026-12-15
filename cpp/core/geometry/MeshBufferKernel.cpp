#include "core/geometry/MeshBufferKernel.hpp"

namespace arscity::geometry {

using namespace arscity::math;

void MeshBufferKernel::applyContactAOVertexColors(
    int32_t vertCount,
    float minY,
    float fadeH,
    float baseAO,
    int32_t hasTopBand,
    float topY,
    float topFadeH
) noexcept {
    const int32_t n = maxi(0, mini(MAX_MESH_VERTS, vertCount));
    const float invFadeH = 1.0f / maxf(0.05f, fadeH);
    const float invTopFadeH = 1.0f / maxf(0.05f, topFadeH);
    const float oneMinusBase = 1.0f - baseAO;

    for (int32_t i = 0; i < n; ++i) {
        const float y = positions[i * 3 + 1];
        const float distBottom = maxf(0.0f, y - minY);
        const float tBottom = clampf(distBottom * invFadeH, 0.0f, 1.0f);
        const float smoothBottom = tBottom * tBottom * (3.0f - 2.0f * tBottom);
        float ao = baseAO + oneMinusBase * smoothBottom;

        if (hasTopBand && y <= topY + 0.02f) {
            const float distTop = maxf(0.0f, topY - y);
            const float tTop = clampf(distTop * invTopFadeH, 0.0f, 1.0f);
            const float smoothTop = tTop * tTop * (3.0f - 2.0f * tTop);
            ao = minf(ao, baseAO + oneMinusBase * smoothTop);
        }

        const int32_t cBase = i * 3;
        colors[cBase + 0] *= ao;
        colors[cBase + 1] *= ao;
        colors[cBase + 2] *= ao;
    }
}

void MeshBufferKernel::transformPositionsAndNormals(
    int32_t vertCount,
    int32_t hasNormals
) noexcept {
    const int32_t n = maxi(0, mini(MAX_MESH_VERTS, vertCount));

    const float m0  = mat16[0],  m1  = mat16[1],  m2  = mat16[2];
    const float m4  = mat16[4],  m5  = mat16[5],  m6  = mat16[6];
    const float m8  = mat16[8],  m9  = mat16[9],  m10 = mat16[10];
    const float m12 = mat16[12], m13 = mat16[13], m14 = mat16[14];
    const float m3  = mat16[3],  m7  = mat16[7],  m11 = mat16[11], m15 = mat16[15];

    const bool isAffine = (absf(m3) < 1e-7f && absf(m7) < 1e-7f && absf(m11) < 1e-7f && absf(m15 - 1.0f) < 1e-7f);

    if (isAffine) {
        for (int32_t i = 0; i < n; ++i) {
            const int32_t base = i * 3;
            const float x = positions[base + 0];
            const float y = positions[base + 1];
            const float z = positions[base + 2];
            positions[base + 0] = m0 * x + m4 * y + m8  * z + m12;
            positions[base + 1] = m1 * x + m5 * y + m9  * z + m13;
            positions[base + 2] = m2 * x + m6 * y + m10 * z + m14;
        }
    } else {
        for (int32_t i = 0; i < n; ++i) {
            const int32_t base = i * 3;
            const float x = positions[base + 0];
            const float y = positions[base + 1];
            const float z = positions[base + 2];
            const float w = m3 * x + m7 * y + m11 * z + m15;
            const float invW = absf(w) > 1e-7f ? (1.0f / w) : 1.0f;
            positions[base + 0] = (m0 * x + m4 * y + m8  * z + m12) * invW;
            positions[base + 1] = (m1 * x + m5 * y + m9  * z + m13) * invW;
            positions[base + 2] = (m2 * x + m6 * y + m10 * z + m14) * invW;
        }
    }

    if (!hasNormals) return;

    // Normal matrix = transpose(inverse(upper3x3(mat16)))
    const float n11 = m0, n12 = m4, n13 = m8;
    const float n21 = m1, n22 = m5, n23 = m9;
    const float n31 = m2, n32 = m6, n33 = m10;

    const float t11 = n22 * n33 - n23 * n32;
    const float t12 = n13 * n32 - n12 * n33;
    const float t13 = n12 * n23 - n13 * n22;
    const float det = n11 * t11 + n21 * t12 + n31 * t13;
    if (absf(det) < 1e-8f) return;
    const float invDet = 1.0f / det;

    const float nm00 = t11 * invDet;
    const float nm01 = (n23 * n31 - n21 * n33) * invDet;
    const float nm02 = (n21 * n32 - n22 * n31) * invDet;
    const float nm10 = t12 * invDet;
    const float nm11 = (n11 * n33 - n13 * n31) * invDet;
    const float nm12 = (n12 * n31 - n11 * n32) * invDet;
    const float nm20 = t13 * invDet;
    const float nm21 = (n13 * n21 - n11 * n23) * invDet;
    const float nm22 = (n11 * n22 - n12 * n21) * invDet;

    for (int32_t i = 0; i < n; ++i) {
        const int32_t base = i * 3;
        const float nx = normals[base + 0];
        const float ny = normals[base + 1];
        const float nz = normals[base + 2];

        const float rx = nm00 * nx + nm01 * ny + nm02 * nz;
        const float ry = nm10 * nx + nm11 * ny + nm12 * nz;
        const float rz = nm20 * nx + nm21 * ny + nm22 * nz;
        const float lenSq = rx * rx + ry * ry + rz * rz;
        if (lenSq > 1e-12f) {
            const float invLen = 1.0f / sqrtf_fast(lenSq);
            normals[base + 0] = rx * invLen;
            normals[base + 1] = ry * invLen;
            normals[base + 2] = rz * invLen;
        }
    }
}

void MeshBufferKernel::computeTriangleVertexNormals(
    int32_t vertCount,
    int32_t indexCount
) noexcept {
    const int32_t vCount = maxi(0, mini(MAX_MESH_VERTS, vertCount));
    if (vCount == 0) return;

    for (int32_t i = 0; i < vCount * 3; ++i) {
        normals[i] = 0.0f;
    }

    auto accumulateCross = [&](int32_t ia, int32_t ib, int32_t ic) noexcept {
        const float ax = positions[ia * 3 + 0];
        const float ay = positions[ia * 3 + 1];
        const float az = positions[ia * 3 + 2];
        const float bx = positions[ib * 3 + 0];
        const float by = positions[ib * 3 + 1];
        const float bz = positions[ib * 3 + 2];
        const float cx = positions[ic * 3 + 0];
        const float cy = positions[ic * 3 + 1];
        const float cz = positions[ic * 3 + 2];

        const float cbx = cx - bx;
        const float cby = cy - by;
        const float cbz = cz - bz;
        const float abx = ax - bx;
        const float aby = ay - by;
        const float abz = az - bz;

        const float nx = cby * abz - cbz * aby;
        const float ny = cbz * abx - cbx * abz;
        const float nz = cbx * aby - cby * abx;

        normals[ia * 3 + 0] += nx;
        normals[ia * 3 + 1] += ny;
        normals[ia * 3 + 2] += nz;

        normals[ib * 3 + 0] += nx;
        normals[ib * 3 + 1] += ny;
        normals[ib * 3 + 2] += nz;

        normals[ic * 3 + 0] += nx;
        normals[ic * 3 + 1] += ny;
        normals[ic * 3 + 2] += nz;
    };

    if (indexCount > 0) {
        const int32_t iCount = mini(MAX_MESH_INDICES, indexCount);
        const uint32_t uvCount = static_cast<uint32_t>(vCount);
        for (int32_t t = 0; t + 2 < iCount; t += 3) {
            const uint32_t ia = indices[t];
            const uint32_t ib = indices[t + 1];
            const uint32_t ic = indices[t + 2];
            if (ia >= uvCount || ib >= uvCount || ic >= uvCount) continue;
            accumulateCross(static_cast<int32_t>(ia), static_cast<int32_t>(ib), static_cast<int32_t>(ic));
        }
    } else {
        for (int32_t i = 0; i + 2 < vCount; i += 3) {
            accumulateCross(i, i + 1, i + 2);
        }
    }

    for (int32_t i = 0; i < vCount; ++i) {
        const int32_t base = i * 3;
        const float nx = normals[base + 0];
        const float ny = normals[base + 1];
        const float nz = normals[base + 2];
        const float lenSq = nx * nx + ny * ny + nz * nz;
        if (lenSq > 1e-12f) {
            const float invLen = 1.0f / sqrtf_fast(lenSq);
            normals[base + 0] = nx * invLen;
            normals[base + 1] = ny * invLen;
            normals[base + 2] = nz * invLen;
        }
    }
}

} // namespace arscity::geometry
