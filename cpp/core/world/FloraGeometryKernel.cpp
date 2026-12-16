#include "core/world/FloraGeometryKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

namespace {

inline float pow135_approx(float t) noexcept {
    if (t <= 0.0f) return 0.0f;
    if (t >= 1.0f) return 1.0f;
    return t * (0.296f + 0.704f * sqrtf_fast(t));
}

inline void hexToRgb(uint32_t hex, float& r, float& g, float& b) noexcept {
    r = static_cast<float>((hex >> 16) & 0xFF) / 255.0f;
    g = static_cast<float>((hex >> 8) & 0xFF) / 255.0f;
    b = static_cast<float>(hex & 0xFF) / 255.0f;
}

inline void transformPoint(const float m[16], float x, float y, float z, float& ox, float& oy, float& oz) noexcept {
    ox = m[0] * x + m[4] * y + m[8] * z + m[12];
    oy = m[1] * x + m[5] * y + m[9] * z + m[13];
    oz = m[2] * x + m[6] * y + m[10] * z + m[14];
}

inline void transformNormal(const float m[16], float x, float y, float z, float& ox, float& oy, float& oz) noexcept {
    // Handles non-uniform scaling safely via inverse-transpose approximation for diagonal scale + orthogonal rot:
    // Use standard linear 3x3 cofactor transpose for small 3x3.
    const float c00 = m[5] * m[10] - m[9] * m[6];
    const float c01 = -(m[1] * m[10] - m[9] * m[2]);
    const float c02 = m[1] * m[6] - m[5] * m[2];
    const float c10 = -(m[4] * m[10] - m[8] * m[6]);
    const float c11 = m[0] * m[10] - m[8] * m[2];
    const float c12 = -(m[0] * m[6] - m[4] * m[2]);
    const float c20 = m[4] * m[9] - m[8] * m[5];
    const float c21 = -(m[0] * m[9] - m[8] * m[1]);
    const float c22 = m[0] * m[5] - m[4] * m[1];

    float nx = c00 * x + c10 * y + c20 * z;
    float ny = c01 * x + c11 * y + c21 * z;
    float nz = c02 * x + c12 * y + c22 * z;
    const float lenSq = nx * nx + ny * ny + nz * nz;
    if (lenSq > 1e-12f) {
        const float inv = 1.0f / sqrtf_fast(lenSq);
        ox = nx * inv;
        oy = ny * inv;
        oz = nz * inv;
    } else {
        ox = 0.0f;
        oy = 1.0f;
        oz = 0.0f;
    }
}

} // namespace

void FloraGeometryKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    rangeStart[0] = 0;
    rangeStart[1] = 0;
    rangeCount[0] = 0;
    rangeCount[1] = 0;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matIdentity() noexcept {
    Mat4f r{};
    r.m[0] = 1.0f; r.m[5] = 1.0f; r.m[10] = 1.0f; r.m[15] = 1.0f;
    return r;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matMul(const Mat4f& a, const Mat4f& b) noexcept {
    Mat4f out{};
    for (int col = 0; col < 4; ++col) {
        for (int row = 0; row < 4; ++row) {
            float sum = 0.0f;
            for (int k = 0; k < 4; ++k) {
                sum += a.m[k * 4 + row] * b.m[col * 4 + k];
            }
            out.m[col * 4 + row] = sum;
        }
    }
    return out;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matTranslate(float x, float y, float z) noexcept {
    Mat4f r = matIdentity();
    r.m[12] = x;
    r.m[13] = y;
    r.m[14] = z;
    return r;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matRotateX(float angle) noexcept {
    Mat4f r = matIdentity();
    const float c = cosf_det(angle);
    const float s = sinf_det(angle);
    r.m[5] = c;  r.m[9] = -s;
    r.m[6] = s;  r.m[10] = c;
    return r;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matRotateY(float angle) noexcept {
    Mat4f r = matIdentity();
    const float c = cosf_det(angle);
    const float s = sinf_det(angle);
    r.m[0] = c;  r.m[8] = s;
    r.m[2] = -s; r.m[10] = c;
    return r;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matRotateZ(float angle) noexcept {
    Mat4f r = matIdentity();
    const float c = cosf_det(angle);
    const float s = sinf_det(angle);
    r.m[0] = c; r.m[4] = -s;
    r.m[1] = s; r.m[5] = c;
    return r;
}

FloraGeometryKernel::Mat4f FloraGeometryKernel::matScale(float sx, float sy, float sz) noexcept {
    Mat4f r = matIdentity();
    r.m[0] = sx;
    r.m[5] = sy;
    r.m[10] = sz;
    return r;
}

int32_t FloraGeometryKernel::pushVertex(
    float px, float py, float pz,
    float nx, float ny, float nz,
    float u, float v,
    float cr, float cg, float cb,
    float mask
) noexcept {
    if (outVertCount >= MAX_FLORA_VERTS) return MAX_FLORA_VERTS - 1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    colors[idx * 3 + 0] = cr;
    colors[idx * 3 + 1] = cg;
    colors[idx * 3 + 2] = cb;
    tintMask[idx] = mask;
    return idx;
}

void FloraGeometryKernel::pushTri(uint32_t i0, uint32_t i1, uint32_t i2) noexcept {
    if (outIndexCount + 3 > MAX_FLORA_INDICES) return;
    indices[outIndexCount++] = i0;
    indices[outIndexCount++] = i1;
    indices[outIndexCount++] = i2;
}

void FloraGeometryKernel::appendTransformedBox(
    float w, float h, float d,
    const Mat4f& xform,
    float cr, float cg, float cb, float mask
) noexcept {
    const float hx = w * 0.5f;
    const float hy = h * 0.5f;
    const float hz = d * 0.5f;

    struct FaceDef {
        float n[3];
        float p[4][3];
    };
    const FaceDef faces[6] = {
        {{0, 0, 1},  {{-hx, -hy, hz}, {hx, -hy, hz}, {hx, hy, hz}, {-hx, hy, hz}}},
        {{0, 0, -1}, {{hx, -hy, -hz}, {-hx, -hy, -hz}, {-hx, hy, -hz}, {hx, hy, -hz}}},
        {{1, 0, 0},  {{hx, -hy, hz}, {hx, -hy, -hz}, {hx, hy, -hz}, {hx, hy, hz}}},
        {{-1, 0, 0}, {{-hx, -hy, -hz}, {-hx, -hy, hz}, {-hx, hy, hz}, {-hx, hy, -hz}}},
        {{0, 1, 0},  {{-hx, hy, hz}, {hx, hy, hz}, {hx, hy, -hz}, {-hx, hy, -hz}}},
        {{0, -1, 0}, {{-hx, -hy, -hz}, {hx, -hy, -hz}, {hx, -hy, hz}, {-hx, -hy, hz}}},
    };
    const float uvsFace[4][2] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};

    for (int f = 0; f < 6; ++f) {
        if (outVertCount + 4 > MAX_FLORA_VERTS || outIndexCount + 6 > MAX_FLORA_INDICES) return;
        float tnx, tny, tnz;
        transformNormal(xform.m, faces[f].n[0], faces[f].n[1], faces[f].n[2], tnx, tny, tnz);
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            float tpx, tpy, tpz;
            transformPoint(xform.m, faces[f].p[k][0], faces[f].p[k][1], faces[f].p[k][2], tpx, tpy, tpz);
            pushVertex(tpx, tpy, tpz, tnx, tny, tnz, uvsFace[k][0], uvsFace[k][1], cr, cg, cb, mask);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void FloraGeometryKernel::appendTransformedCylinder(
    float radiusTop, float radiusBottom, float height, int32_t radialSegs,
    const Mat4f& xform,
    float cr, float cg, float cb, float mask
) noexcept {
    if (radialSegs < 3) radialSegs = 3;
    const float halfH = height * 0.5f;
    const float slopeY = (radiusBottom - radiusTop) / (height > 1e-4f ? height : 1e-4f);

    const uint32_t sideBase = static_cast<uint32_t>(outVertCount);
    for (int32_t i = 0; i <= radialSegs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(radialSegs);
        const float theta = u * TWO_PI;
        const float st = sinf_det(theta);
        const float ct = cosf_det(theta);

        const float nLen = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        const float lnx = st / nLen;
        const float lny = slopeY / nLen;
        const float lnz = ct / nLen;
        float tnx, tny, tnz;
        transformNormal(xform.m, lnx, lny, lnz, tnx, tny, tnz);

        float tpx, tpy, tpz;
        transformPoint(xform.m, radiusTop * st, halfH, radiusTop * ct, tpx, tpy, tpz);
        pushVertex(tpx, tpy, tpz, tnx, tny, tnz, u, 1.0f, cr, cg, cb, mask);

        transformPoint(xform.m, radiusBottom * st, -halfH, radiusBottom * ct, tpx, tpy, tpz);
        pushVertex(tpx, tpy, tpz, tnx, tny, tnz, u, 0.0f, cr, cg, cb, mask);
    }

    for (int32_t i = 0; i < radialSegs; ++i) {
        const uint32_t t0 = sideBase + static_cast<uint32_t>(i * 2);
        const uint32_t b0 = t0 + 1;
        const uint32_t t1 = t0 + 2;
        const uint32_t b1 = t0 + 3;
        pushTri(t0, b0, t1);
        pushTri(b0, b1, t1);
    }

    // Top & bottom caps
    for (int cap = 0; cap < 2; ++cap) {
        const float r = (cap == 0) ? radiusTop : radiusBottom;
        if (r <= 1e-5f) continue;
        const float yCap = (cap == 0) ? halfH : -halfH;
        const float nyCap = (cap == 0) ? 1.0f : -1.0f;
        float tnx, tny, tnz;
        transformNormal(xform.m, 0.0f, nyCap, 0.0f, tnx, tny, tnz);

        float cx, cy, cz;
        transformPoint(xform.m, 0.0f, yCap, 0.0f, cx, cy, cz);
        const uint32_t centerIdx = static_cast<uint32_t>(
            pushVertex(cx, cy, cz, tnx, tny, tnz, 0.5f, 0.5f, cr, cg, cb, mask)
        );
        const uint32_t ringStart = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= radialSegs; ++i) {
            const float theta = (static_cast<float>(i) / static_cast<float>(radialSegs)) * TWO_PI;
            const float st = sinf_det(theta);
            const float ct = cosf_det(theta);
            float vx, vy, vz;
            transformPoint(xform.m, r * st, yCap, r * ct, vx, vy, vz);
            pushVertex(vx, vy, vz, tnx, tny, tnz, 0.5f + 0.5f * st, 0.5f + 0.5f * ct, cr, cg, cb, mask);
        }
        for (int32_t i = 0; i < radialSegs; ++i) {
            if (cap == 0) {
                pushTri(centerIdx, ringStart + static_cast<uint32_t>(i), ringStart + static_cast<uint32_t>(i + 1));
            } else {
                pushTri(centerIdx, ringStart + static_cast<uint32_t>(i + 1), ringStart + static_cast<uint32_t>(i));
            }
        }
    }
}

void FloraGeometryKernel::appendTransformedCone(
    float radius, float height, int32_t radialSegs,
    const Mat4f& xform,
    float cr, float cg, float cb, float mask
) noexcept {
    appendTransformedCylinder(0.0f, radius, height, radialSegs, xform, cr, cg, cb, mask);
}

void FloraGeometryKernel::appendTransformedSphere(
    float radius, int32_t widthSegs, int32_t heightSegs,
    const Mat4f& xform,
    float cr, float cg, float cb, float mask
) noexcept {
    if (widthSegs < 4) widthSegs = 4;
    if (heightSegs < 3) heightSegs = 3;

    const uint32_t base = static_cast<uint32_t>(outVertCount);
    const int32_t stride = widthSegs + 1;

    for (int32_t iy = 0; iy <= heightSegs; ++iy) {
        const float v = static_cast<float>(iy) / static_cast<float>(heightSegs);
        const float phi = v * PI;
        const float sp = sinf_det(phi);
        const float cp = cosf_det(phi);

        for (int32_t ix = 0; ix <= widthSegs; ++ix) {
            const float u = static_cast<float>(ix) / static_cast<float>(widthSegs);
            const float theta = u * TWO_PI;
            const float st = sinf_det(theta);
            const float ct = cosf_det(theta);

            const float nx = -ct * sp;
            const float ny = cp;
            const float nz = st * sp;

            float px, py, pz;
            transformPoint(xform.m, radius * nx, radius * ny, radius * nz, px, py, pz);
            float tnx, tny, tnz;
            transformNormal(xform.m, nx, ny, nz, tnx, tny, tnz);

            pushVertex(px, py, pz, tnx, tny, tnz, u, 1.0f - v, cr, cg, cb, mask);
        }
    }

    for (int32_t iy = 0; iy < heightSegs; ++iy) {
        for (int32_t ix = 0; ix < widthSegs; ++ix) {
            const uint32_t a = base + static_cast<uint32_t>(iy * stride + ix + 1);
            const uint32_t b = base + static_cast<uint32_t>(iy * stride + ix);
            const uint32_t c = base + static_cast<uint32_t>((iy + 1) * stride + ix);
            const uint32_t d = base + static_cast<uint32_t>((iy + 1) * stride + ix + 1);
            if (iy != 0) pushTri(a, b, d);
            if (iy != heightSegs - 1) pushTri(b, c, d);
        }
    }
}

void FloraGeometryKernel::appendTransformedTorus(
    float majorR, float minorR, int32_t radialSegs, int32_t tubularSegs,
    const Mat4f& xform,
    float cr, float cg, float cb, float mask
) noexcept {
    if (radialSegs < 3) radialSegs = 3;
    if (tubularSegs < 3) tubularSegs = 3;

    const uint32_t base = static_cast<uint32_t>(outVertCount);
    const int32_t stride = tubularSegs + 1;

    for (int32_t j = 0; j <= radialSegs; ++j) {
        const float vj = static_cast<float>(j) / static_cast<float>(radialSegs);
        const float v = vj * TWO_PI;
        const float cv = cosf_det(v);
        const float sv = sinf_det(v);

        for (int32_t i = 0; i <= tubularSegs; ++i) {
            const float ui = static_cast<float>(i) / static_cast<float>(tubularSegs);
            const float u = ui * TWO_PI;
            const float cu = cosf_det(u);
            const float su = sinf_det(u);

            const float ringR = majorR + minorR * cv;
            const float lx = ringR * cu;
            const float ly = ringR * su;
            const float lz = minorR * sv;

            const float lnx = cv * cu;
            const float lny = cv * su;
            const float lnz = sv;

            float px, py, pz;
            transformPoint(xform.m, lx, ly, lz, px, py, pz);
            float tnx, tny, tnz;
            transformNormal(xform.m, lnx, lny, lnz, tnx, tny, tnz);

            pushVertex(px, py, pz, tnx, tny, tnz, ui, vj, cr, cg, cb, mask);
        }
    }

    for (int32_t j = 1; j <= radialSegs; ++j) {
        for (int32_t i = 1; i <= tubularSegs; ++i) {
            const uint32_t a = base + static_cast<uint32_t>(stride * j + i - 1);
            const uint32_t b = base + static_cast<uint32_t>(stride * (j - 1) + i - 1);
            const uint32_t c = base + static_cast<uint32_t>(stride * (j - 1) + i);
            const uint32_t d = base + static_cast<uint32_t>(stride * j + i);
            pushTri(a, b, d);
            pushTri(b, c, d);
        }
    }
}

int32_t FloraGeometryKernel::buildCoconutPalm(float scaleRadius) noexcept {
    reset();
    const float rad = (scaleRadius > 0.1f) ? scaleRadius : 2.8f;
    const float s = rad / 2.8f;

    const float baseRootY = -0.25f;
    const float crownTopY = 5.85f * s;
    const float totalSpanY = crownTopY - baseRootY;
    const int32_t segCount = 8;
    const float segH = totalSpanY / static_cast<float>(segCount);
    const float maxCurveZ = 1.18f * s;

    float trunkR, trunkG, trunkB;
    hexToRgb(0x6e5540, trunkR, trunkG, trunkB);

    // 1. Curved organic coconut trunk with bark rings and coconut cluster (Range 0)
    for (int32_t i = 0; i < segCount; ++i) {
        const float t0 = static_cast<float>(i) / static_cast<float>(segCount);
        const float t1 = static_cast<float>(i + 1) / static_cast<float>(segCount);
        const float tMid = (t0 + t1) * 0.5f;

        const float rBot = (0.22f - t0 * 0.09f) * s;
        const float rTop = (0.22f - t1 * 0.09f) * s;
        const float yMid = baseRootY + tMid * totalSpanY;
        const float zMid = pow135_approx(tMid) * maxCurveZ;
        const float tiltX = 0.14f + 0.11f * tMid;

        const Mat4f segXf = matMul(matTranslate(0.0f, yMid, zMid), matRotateX(tiltX));
        appendTransformedCylinder(rTop, rBot, segH + 0.05f * s, 8, segXf, trunkR, trunkG, trunkB, 0.0f);

        if (i > 0) {
            const float yRing = baseRootY + t0 * totalSpanY;
            const float zRing = pow135_approx(t0) * maxCurveZ;
            const Mat4f ringXf = matMul(matTranslate(0.0f, yRing, zRing), matRotateX(HALF_PI + tiltX));
            appendTransformedTorus(rBot * 1.03f, 0.018f * s, 5, 8, ringXf, trunkR, trunkG, trunkB, 0.0f);
        }
    }

    const float crownZ = maxCurveZ;
    const float nutOffsets[5][3] = {
        { 0.14f * s, crownTopY - 0.16f * s, crownZ + 0.10f * s},
        {-0.14f * s, crownTopY - 0.16f * s, crownZ + 0.08f * s},
        { 0.0f,      crownTopY - 0.18f * s, crownZ - 0.14f * s},
        { 0.12f * s, crownTopY - 0.22f * s, crownZ - 0.08f * s},
        {-0.12f * s, crownTopY - 0.22f * s, crownZ - 0.06f * s},
    };
    for (int32_t k = 0; k < 5; ++k) {
        const Mat4f nutXf = matMul(
            matTranslate(nutOffsets[k][0], nutOffsets[k][1], nutOffsets[k][2]),
            matScale(0.92f, 1.15f, 0.92f)
        );
        appendTransformedSphere(0.11f * s, 6, 6, nutXf, trunkR, trunkG, trunkB, 0.0f);
    }

    // Ground-calibrate trunk bottom strictly to baseRootY = -0.25m
    float trunkMinY = 1e9f;
    for (int32_t v = 0; v < outVertCount; ++v) {
        if (positions[v * 3 + 1] < trunkMinY) trunkMinY = positions[v * 3 + 1];
    }
    const float deltaY = (outVertCount > 0) ? (baseRootY - trunkMinY) : 0.0f;
    if (deltaY > 1e-4f || deltaY < -1e-4f) {
        for (int32_t v = 0; v < outVertCount; ++v) {
            positions[v * 3 + 1] += deltaY;
        }
    }

    rangeStart[0] = 0;
    rangeCount[0] = outIndexCount;

    // 2. Crown of 8 arching palm fronds (Range 1)
    float leafR, leafG, leafB;
    hexToRgb(0x3b852e, leafR, leafG, leafB);
    const float effectiveCrownY = crownTopY + deltaY;
    const int32_t frondCount = 8;

    for (int32_t f = 0; f < frondCount; ++f) {
        const float yaw = (static_cast<float>(f) / static_cast<float>(frondCount)) * TWO_PI + ((f % 2) ? 0.08f : 0.0f);
        const float tierLift = (f % 2) ? 0.10f : 0.0f;
        const Mat4f crownPlace = matMul(matTranslate(0.0f, effectiveCrownY, crownZ), matRotateY(yaw));

        const Mat4f xf1 = matMul(crownPlace, matMul(matTranslate(0.0f, 0.12f * s, 0.46f * s), matRotateX(-0.24f - tierLift)));
        appendTransformedBox(0.36f * s, 0.05f * s, 0.95f * s, xf1, leafR, leafG, leafB, 1.0f);

        const Mat4f xf2 = matMul(crownPlace, matMul(matTranslate(0.0f, 0.16f * s, 1.38f * s), matRotateX(0.16f - tierLift * 0.5f)));
        appendTransformedBox(0.48f * s, 0.045f * s, 1.05f * s, xf2, leafR, leafG, leafB, 1.0f);

        const Mat4f xf3 = matMul(crownPlace, matMul(matTranslate(0.0f, -0.18f * s, 2.22f * s), matRotateX(0.56f)));
        appendTransformedBox(0.30f * s, 0.04f * s, 0.92f * s, xf3, leafR, leafG, leafB, 1.0f);
    }

    const Mat4f heartXf = matTranslate(0.0f, effectiveCrownY + 0.06f * s, crownZ);
    appendTransformedSphere(0.28f * s, 6, 5, heartXf, leafR, leafG, leafB, 1.0f);

    rangeStart[1] = rangeCount[0];
    rangeCount[1] = outIndexCount - rangeCount[0];
    return outIndexCount;
}

int32_t FloraGeometryKernel::buildHighlandPine(float scaleRadius, int32_t extendSlopeRoot) noexcept {
    reset();
    const float rad = (scaleRadius > 0.1f) ? scaleRadius : 2.4f;
    const float s = rad / 2.4f;

    const float rootMinY = extendSlopeRoot ? -0.35f : 0.0f;
    const float trunkTopY = 6.6f * s;
    const float trunkH = trunkTopY - rootMinY;

    float tr, tg, tb;
    hexToRgb(0x4a281e, tr, tg, tb);
    appendTransformedCylinder(0.14f * s, 0.28f * s, trunkH, 8, matTranslate(0.0f, rootMinY + trunkH * 0.5f, 0.0f), tr, tg, tb, 0.0f);

    rangeStart[0] = 0;
    rangeCount[0] = outIndexCount;

    // 5 layered conical pine needle canopy tiers (#2D5A40 & #3A6B4E) from 1.8m to 8.5m
    struct TierSpec {
        float r;
        float h;
        float baseY;
        uint32_t hex;
    };
    const TierSpec tiers[5] = {
        {rad * 1.00f, 2.2f * s, 1.8f * s, 0x2d5a40},
        {rad * 0.84f, 2.0f * s, 3.0f * s, 0x3a6b4e},
        {rad * 0.68f, 1.9f * s, 4.2f * s, 0x2d5a40},
        {rad * 0.52f, 1.7f * s, 5.5f * s, 0x3a6b4e},
        {rad * 0.35f, 1.7f * s, 6.8f * s, 0x3a6b4e},
    };
    for (int32_t i = 0; i < 5; ++i) {
        float cr, cg, cb;
        hexToRgb(tiers[i].hex, cr, cg, cb);
        const Mat4f coneXf = matMul(
            matTranslate(0.0f, tiers[i].baseY + tiers[i].h * 0.5f, 0.0f),
            matRotateY(static_cast<float>(i) * 0.4f)
        );
        appendTransformedCone(tiers[i].r, tiers[i].h, 8, coneXf, cr, cg, cb, 1.0f);
    }

    rangeStart[1] = rangeCount[0];
    rangeCount[1] = outIndexCount - rangeCount[0];
    return outIndexCount;
}

int32_t FloraGeometryKernel::buildTropicalShadeTree(float scaleRadius, float totalHeight, int32_t variantId) noexcept {
    reset();
    const float rad = (scaleRadius > 0.1f) ? scaleRadius : 3.4f;
    const float h = (totalHeight > 1.0f) ? totalHeight : 6.8f;
    const float s = rad / 3.4f;
    const float trunkH = h * 0.48f;

    float tr, tg, tb;
    hexToRgb(0x634d3b, tr, tg, tb);
    // Main trunk anchored cleanly at Y = 0.0m
    appendTransformedCylinder(0.18f * s, 0.28f * s, trunkH, 8, matTranslate(0.0f, trunkH * 0.5f, 0.0f), tr, tg, tb, 0.0f);

    // 3 primary structural branches reaching outward into crown
    for (int32_t b = 0; b < 3; ++b) {
        const float yaw = static_cast<float>(b) * (TWO_PI / 3.0f) + 0.35f;
        const float branchH = trunkH * 0.58f;
        const Mat4f bXf = matMul(
            matRotateY(yaw),
            matMul(matTranslate(0.0f, trunkH * 0.92f, 0.36f * rad), matRotateX(0.55f))
        );
        appendTransformedCylinder(0.09f * s, 0.14f * s, branchH, 6, bXf, tr, tg, tb, 0.0f);
    }

    rangeStart[0] = 0;
    rangeCount[0] = outIndexCount;

    const uint32_t leafPalette[3] = {0x4a823f, 0xe89ab4, 0x5c9149};
    const uint32_t hex = leafPalette[(variantId >= 0 ? variantId : 0) % 3];
    float lr, lg, lb;
    hexToRgb(hex, lr, lg, lb);

    const float crownCenterY = trunkH + h * 0.26f;
    const float lobeOffsets[5][4] = {
        {0.0f,           crownCenterY + h * 0.08f,  0.0f,          rad * 0.72f},
        {rad * 0.42f,    crownCenterY,              rad * 0.18f,   rad * 0.54f},
        {-rad * 0.44f,   crownCenterY - 0.15f,      rad * 0.14f,   rad * 0.52f},
        {rad * 0.10f,    crownCenterY - 0.10f,     -rad * 0.44f,   rad * 0.56f},
        {-rad * 0.18f,   crownCenterY + 0.12f,      rad * 0.38f,   rad * 0.48f},
    };
    for (int32_t k = 0; k < 5; ++k) {
        const Mat4f lobeXf = matMul(
            matTranslate(lobeOffsets[k][0], lobeOffsets[k][1], lobeOffsets[k][2]),
            matScale(1.05f, 0.68f, 1.05f)
        );
        appendTransformedSphere(lobeOffsets[k][3], 9, 6, lobeXf, lr, lg, lb, 1.0f);
    }

    rangeStart[1] = rangeCount[0];
    rangeCount[1] = outIndexCount - rangeCount[0];
    return outIndexCount;
}

} // namespace arscity::world
