#include "core/simulation/AgentMeshKernel.hpp"

namespace arscity::simulation {

using namespace arscity::math;

namespace {

constexpr uint32_t VEHICLE_TIRE_RUBBER_HEX = 0x1b2028;
constexpr uint32_t VEHICLE_RIM_ALLOY_HEX   = 0x7d8a99;
constexpr uint32_t VEHICLE_HUB_CAP_HEX     = 0x2a323d;

constexpr uint32_t SKIN_TONE_HEX  = 0xd8a888;
constexpr uint32_t HAIR_DARK_HEX  = 0x201a16;
constexpr uint32_t SHOE_BODY_HEX  = 0x242b35;
constexpr uint32_t SHOE_SOLE_HEX  = 0x9aa3ad;
constexpr uint32_t BELT_DARK_HEX  = 0x1f2630;

inline float pow24_approx(float x) noexcept {
    if (x <= 0.0f) return 0.0f;
    if (x >= 1.0f) return 1.0f;
    const float x2 = x * x;
    return x2 * (0.60f + 0.40f * x); // smooth monotonic match on [0,1] for x^2.4
}

inline void transformPoint(const float m[16], float x, float y, float z, float& ox, float& oy, float& oz) noexcept {
    ox = m[0] * x + m[4] * y + m[8] * z + m[12];
    oy = m[1] * x + m[5] * y + m[9] * z + m[13];
    oz = m[2] * x + m[6] * y + m[10] * z + m[14];
}

inline void transformNormal(const float m[16], float x, float y, float z, float& ox, float& oy, float& oz) noexcept {
    const float c00 = m[5] * m[10] - m[9] * m[6];
    const float c01 = -(m[1] * m[10] - m[9] * m[2]);
    const float c02 = m[1] * m[6] - m[5] * m[2];
    const float c10 = -(m[4] * m[10] - m[8] * m[6]);
    const float c11 = m[0] * m[10] - m[8] * m[2];
    const float c12 = -(m[0] * m[6] - m[4] * m[2]);
    const float c20 = m[4] * m[9] - m[8] * m[5];
    const float c21 = -(m[0] * m[9] - m[8] * m[1]);
    const float c22 = m[0] * m[5] - m[4] * m[1];

    const float nx = c00 * x + c10 * y + c20 * z;
    const float ny = c01 * x + c11 * y + c21 * z;
    const float nz = c02 * x + c12 * y + c22 * z;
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

struct VehicleSpecC {
    float length;
    float width;
    float height;
    float wheelbase;
    float tireRadius;
    float tireWidth;
    float groundClearance;
};

constexpr VehicleSpecC VEHICLE_SPECS[4] = {
    {3.65f, 1.68f, 1.52f, 2.42f, 0.31f, 0.20f, 0.15f}, // 0 hatchback
    {4.48f, 1.76f, 1.72f, 2.76f, 0.33f, 0.22f, 0.19f}, // 1 mpv
    {4.66f, 1.80f, 1.44f, 2.72f, 0.33f, 0.22f, 0.14f}, // 2 sedan
    {6.35f, 2.12f, 2.62f, 3.65f, 0.41f, 0.26f, 0.25f}, // 3 shuttle
};

} // namespace

void AgentMeshKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
}

AgentMeshKernel::Mat4f AgentMeshKernel::matIdentity() noexcept {
    Mat4f r{};
    r.m[0] = 1.0f; r.m[5] = 1.0f; r.m[10] = 1.0f; r.m[15] = 1.0f;
    return r;
}

AgentMeshKernel::Mat4f AgentMeshKernel::matMul(const Mat4f& a, const Mat4f& b) noexcept {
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

AgentMeshKernel::Mat4f AgentMeshKernel::matTranslate(float x, float y, float z) noexcept {
    Mat4f r = matIdentity();
    r.m[12] = x;
    r.m[13] = y;
    r.m[14] = z;
    return r;
}

AgentMeshKernel::Mat4f AgentMeshKernel::matRotateX(float angle) noexcept {
    Mat4f r = matIdentity();
    const float c = cosf_det(angle);
    const float s = sinf_det(angle);
    r.m[5] = c;  r.m[9] = -s;
    r.m[6] = s;  r.m[10] = c;
    return r;
}

AgentMeshKernel::Mat4f AgentMeshKernel::matRotateY(float angle) noexcept {
    Mat4f r = matIdentity();
    const float c = cosf_det(angle);
    const float s = sinf_det(angle);
    r.m[0] = c;  r.m[8] = s;
    r.m[2] = -s; r.m[10] = c;
    return r;
}

AgentMeshKernel::Mat4f AgentMeshKernel::matRotateZ(float angle) noexcept {
    Mat4f r = matIdentity();
    const float c = cosf_det(angle);
    const float s = sinf_det(angle);
    r.m[0] = c; r.m[4] = -s;
    r.m[1] = s; r.m[5] = c;
    return r;
}

AgentMeshKernel::Mat4f AgentMeshKernel::matScale(float sx, float sy, float sz) noexcept {
    Mat4f r = matIdentity();
    r.m[0] = sx;
    r.m[5] = sy;
    r.m[10] = sz;
    return r;
}

int32_t AgentMeshKernel::pushVertex(
    float px, float py, float pz,
    float nx, float ny, float nz,
    float u, float v,
    uint32_t hexColor,
    float mask
) noexcept {
    if (outVertCount >= MAX_AGENT_VERTS) return MAX_AGENT_VERTS - 1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = px;
    positions[idx * 3 + 1] = py;
    positions[idx * 3 + 2] = pz;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    colors[idx * 3 + 0] = static_cast<float>((hexColor >> 16) & 0xFF) / 255.0f;
    colors[idx * 3 + 1] = static_cast<float>((hexColor >> 8) & 0xFF) / 255.0f;
    colors[idx * 3 + 2] = static_cast<float>(hexColor & 0xFF) / 255.0f;
    tintMask[idx] = mask;
    return idx;
}

void AgentMeshKernel::pushTri(uint32_t i0, uint32_t i1, uint32_t i2) noexcept {
    if (outIndexCount + 3 > MAX_AGENT_INDICES) return;
    indices[outIndexCount++] = i0;
    indices[outIndexCount++] = i1;
    indices[outIndexCount++] = i2;
}

void AgentMeshKernel::recomputeNormalsRange(int32_t vertStart, int32_t idxStart) noexcept {
    for (int32_t v = vertStart; v < outVertCount; ++v) {
        normals[v * 3 + 0] = 0.0f;
        normals[v * 3 + 1] = 0.0f;
        normals[v * 3 + 2] = 0.0f;
    }
    for (int32_t i = idxStart; i + 2 < outIndexCount; i += 3) {
        const uint32_t a = indices[i + 0];
        const uint32_t b = indices[i + 1];
        const uint32_t c = indices[i + 2];
        const float ax = positions[a * 3 + 0], ay = positions[a * 3 + 1], az = positions[a * 3 + 2];
        const float bx = positions[b * 3 + 0], by = positions[b * 3 + 1], bz = positions[b * 3 + 2];
        const float cx = positions[c * 3 + 0], cy = positions[c * 3 + 1], cz = positions[c * 3 + 2];

        const float abx = bx - ax, aby = by - ay, abz = bz - az;
        const float acx = cx - ax, acy = cy - ay, acz = cz - az;
        const float fnx = aby * acz - abz * acy;
        const float fny = abz * acx - abx * acz;
        const float fnz = abx * acy - aby * acx;

        normals[a * 3 + 0] += fnx; normals[a * 3 + 1] += fny; normals[a * 3 + 2] += fnz;
        normals[b * 3 + 0] += fnx; normals[b * 3 + 1] += fny; normals[b * 3 + 2] += fnz;
        normals[c * 3 + 0] += fnx; normals[c * 3 + 1] += fny; normals[c * 3 + 2] += fnz;
    }
    for (int32_t v = vertStart; v < outVertCount; ++v) {
        const float nx = normals[v * 3 + 0];
        const float ny = normals[v * 3 + 1];
        const float nz = normals[v * 3 + 2];
        const float lenSq = nx * nx + ny * ny + nz * nz;
        if (lenSq > 1e-12f) {
            const float inv = 1.0f / sqrtf_fast(lenSq);
            normals[v * 3 + 0] = nx * inv;
            normals[v * 3 + 1] = ny * inv;
            normals[v * 3 + 2] = nz * inv;
        } else {
            normals[v * 3 + 1] = 1.0f;
        }
    }
}

void AgentMeshKernel::appendBox(
    float w, float h, float d,
    const Mat4f& xform,
    uint32_t hexColor, float mask
) noexcept {
    const float hx = w * 0.5f;
    const float hy = h * 0.5f;
    const float hz = d * 0.5f;
    struct FaceDef { float n[3]; float p[4][3]; };
    const FaceDef faces[6] = {
        {{0, 0, 1},  {{-hx, -hy, hz}, {hx, -hy, hz}, {hx, hy, hz}, {-hx, hy, hz}}},
        {{0, 0, -1}, {{hx, -hy, -hz}, {-hx, -hy, -hz}, {-hx, hy, -hz}, {hx, hy, -hz}}},
        {{1, 0, 0},  {{hx, -hy, hz}, {hx, -hy, -hz}, {hx, hy, -hz}, {hx, hy, hz}}},
        {{-1, 0, 0}, {{-hx, -hy, -hz}, {-hx, -hy, hz}, {-hx, hy, hz}, {-hx, hy, -hz}}},
        {{0, 1, 0},  {{-hx, hy, hz}, {hx, hy, hz}, {hx, hy, -hz}, {-hx, hy, -hz}}},
        {{0, -1, 0}, {{-hx, -hy, -hz}, {hx, -hy, -hz}, {hx, -hy, hz}, {-hx, -hy, hz}}},
    };
    const float uvC[4][2] = {{0, 0}, {1, 0}, {1, 1}, {0, 1}};
    for (int f = 0; f < 6; ++f) {
        if (outVertCount + 4 > MAX_AGENT_VERTS || outIndexCount + 6 > MAX_AGENT_INDICES) return;
        float tnx, tny, tnz;
        transformNormal(xform.m, faces[f].n[0], faces[f].n[1], faces[f].n[2], tnx, tny, tnz);
        const uint32_t base = static_cast<uint32_t>(outVertCount);
        for (int k = 0; k < 4; ++k) {
            float tpx, tpy, tpz;
            transformPoint(xform.m, faces[f].p[k][0], faces[f].p[k][1], faces[f].p[k][2], tpx, tpy, tpz);
            pushVertex(tpx, tpy, tpz, tnx, tny, tnz, uvC[k][0], uvC[k][1], hexColor, mask);
        }
        pushTri(base + 0, base + 1, base + 2);
        pushTri(base + 0, base + 2, base + 3);
    }
}

void AgentMeshKernel::appendCylinder(
    float radiusTop, float radiusBottom, float height, int32_t radialSegs,
    const Mat4f& xform,
    uint32_t hexColor, float mask,
    int32_t openEnded,
    float thetaStart,
    float thetaLength
) noexcept {
    if (radialSegs < 3) radialSegs = 3;
    const float halfH = height * 0.5f;
    const float slopeY = (radiusBottom - radiusTop) / (height > 1e-4f ? height : 1e-4f);
    const uint32_t sideBase = static_cast<uint32_t>(outVertCount);

    for (int32_t i = 0; i <= radialSegs; ++i) {
        const float u = static_cast<float>(i) / static_cast<float>(radialSegs);
        const float theta = thetaStart + u * thetaLength;
        const float st = sinf_det(theta);
        const float ct = cosf_det(theta);
        const float nLen = sqrtf_fast(st * st + slopeY * slopeY + ct * ct);
        float tnx, tny, tnz;
        transformNormal(xform.m, st / nLen, slopeY / nLen, ct / nLen, tnx, tny, tnz);

        float tpx, tpy, tpz;
        transformPoint(xform.m, radiusTop * st, halfH, radiusTop * ct, tpx, tpy, tpz);
        pushVertex(tpx, tpy, tpz, tnx, tny, tnz, u, 1.0f, hexColor, mask);
        transformPoint(xform.m, radiusBottom * st, -halfH, radiusBottom * ct, tpx, tpy, tpz);
        pushVertex(tpx, tpy, tpz, tnx, tny, tnz, u, 0.0f, hexColor, mask);
    }
    for (int32_t i = 0; i < radialSegs; ++i) {
        const uint32_t t0 = sideBase + static_cast<uint32_t>(i * 2);
        pushTri(t0, t0 + 1, t0 + 2);
        pushTri(t0 + 1, t0 + 3, t0 + 2);
    }

    if (openEnded) return;

    for (int cap = 0; cap < 2; ++cap) {
        const float r = (cap == 0) ? radiusTop : radiusBottom;
        if (r <= 1e-5f) continue;
        const float yCap = (cap == 0) ? halfH : -halfH;
        const float nyCap = (cap == 0) ? 1.0f : -1.0f;
        float tnx, tny, tnz;
        transformNormal(xform.m, 0.0f, nyCap, 0.0f, tnx, tny, tnz);
        float cx, cy, cz;
        transformPoint(xform.m, 0.0f, yCap, 0.0f, cx, cy, cz);
        const uint32_t cIdx = static_cast<uint32_t>(pushVertex(cx, cy, cz, tnx, tny, tnz, 0.5f, 0.5f, hexColor, mask));
        const uint32_t rBase = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i <= radialSegs; ++i) {
            const float u = static_cast<float>(i) / static_cast<float>(radialSegs);
            const float theta = thetaStart + u * thetaLength;
            const float st = sinf_det(theta);
            const float ct = cosf_det(theta);
            float vx, vy, vz;
            transformPoint(xform.m, r * st, yCap, r * ct, vx, vy, vz);
            pushVertex(vx, vy, vz, tnx, tny, tnz, 0.5f + 0.5f * st, 0.5f + 0.5f * ct, hexColor, mask);
        }
        for (int32_t i = 0; i < radialSegs; ++i) {
            if (cap == 0) pushTri(cIdx, rBase + static_cast<uint32_t>(i), rBase + static_cast<uint32_t>(i + 1));
            else pushTri(cIdx, rBase + static_cast<uint32_t>(i + 1), rBase + static_cast<uint32_t>(i));
        }
    }
}

void AgentMeshKernel::appendSphere(
    float radius, int32_t widthSegs, int32_t heightSegs,
    const Mat4f& xform,
    uint32_t hexColor, float mask,
    float phiStart, float phiLength,
    float thetaStart, float thetaLength
) noexcept {
    if (widthSegs < 4) widthSegs = 4;
    if (heightSegs < 3) heightSegs = 3;
    const uint32_t base = static_cast<uint32_t>(outVertCount);
    const int32_t stride = widthSegs + 1;

    for (int32_t iy = 0; iy <= heightSegs; ++iy) {
        const float v = static_cast<float>(iy) / static_cast<float>(heightSegs);
        const float theta = thetaStart + v * thetaLength;
        const float st = sinf_det(theta);
        const float ct = cosf_det(theta);
        for (int32_t ix = 0; ix <= widthSegs; ++ix) {
            const float u = static_cast<float>(ix) / static_cast<float>(widthSegs);
            const float phi = phiStart + u * phiLength;
            const float sp = sinf_det(phi);
            const float cp = cosf_det(phi);

            const float nx = -cp * st;
            const float ny = ct;
            const float nz = sp * st;
            float px, py, pz, tnx, tny, tnz;
            transformPoint(xform.m, radius * nx, radius * ny, radius * nz, px, py, pz);
            transformNormal(xform.m, nx, ny, nz, tnx, tny, tnz);
            pushVertex(px, py, pz, tnx, tny, tnz, u, 1.0f - v, hexColor, mask);
        }
    }

    for (int32_t iy = 0; iy < heightSegs; ++iy) {
        for (int32_t ix = 0; ix < widthSegs; ++ix) {
            const uint32_t a = base + static_cast<uint32_t>(iy * stride + ix + 1);
            const uint32_t b = base + static_cast<uint32_t>(iy * stride + ix);
            const uint32_t c = base + static_cast<uint32_t>((iy + 1) * stride + ix);
            const uint32_t d = base + static_cast<uint32_t>((iy + 1) * stride + ix + 1);
            if (iy != 0 || thetaStart > 1e-4f) pushTri(a, b, d);
            if (iy != heightSegs - 1 || thetaStart + thetaLength < PI - 1e-4f) pushTri(b, c, d);
        }
    }
}

void AgentMeshKernel::appendCapsule(
    float radius, float length, int32_t capSegs, int32_t radialSegs,
    const Mat4f& xform,
    uint32_t hexColor, float mask
) noexcept {
    if (capSegs < 2) capSegs = 2;
    if (radialSegs < 6) radialSegs = 6;
    const float halfLen = length * 0.5f;
    const int32_t totalLat = capSegs * 2 + 1;
    const int32_t stride = radialSegs + 1;
    const uint32_t base = static_cast<uint32_t>(outVertCount);

    for (int32_t iy = 0; iy <= totalLat; ++iy) {
        float y = 0.0f;
        float rRing = radius;
        float ny = 0.0f;
        float rScale = 1.0f;

        if (iy <= capSegs) {
            // Top hemisphere: alpha from 0 (pole +r) to PI/2 (equator)
            const float t = static_cast<float>(iy) / static_cast<float>(capSegs);
            const float alpha = t * HALF_PI;
            ny = cosf_det(alpha);
            rScale = sinf_det(alpha);
            y = halfLen + radius * ny;
            rRing = radius * rScale;
        } else {
            // Bottom hemisphere: alpha from PI/2 (equator) to PI (bottom pole -r)
            const float t = static_cast<float>(iy - capSegs - 1) / static_cast<float>(capSegs);
            const float alpha = HALF_PI + t * HALF_PI;
            ny = cosf_det(alpha);
            rScale = sinf_det(alpha);
            y = -halfLen + radius * ny;
            rRing = radius * rScale;
        }

        const float v = 1.0f - static_cast<float>(iy) / static_cast<float>(totalLat);
        for (int32_t ix = 0; ix <= radialSegs; ++ix) {
            const float u = static_cast<float>(ix) / static_cast<float>(radialSegs);
            const float phi = u * TWO_PI;
            const float cp = cosf_det(phi);
            const float sp = sinf_det(phi);

            const float pxLocal = -rRing * cp;
            const float pzLocal = rRing * sp;
            const float nxLocal = -rScale * cp;
            const float nzLocal = rScale * sp;

            float px, py, pz, tnx, tny, tnz;
            transformPoint(xform.m, pxLocal, y, pzLocal, px, py, pz);
            transformNormal(xform.m, nxLocal, ny, nzLocal, tnx, tny, tnz);
            pushVertex(px, py, pz, tnx, tny, tnz, u, v, hexColor, mask);
        }
    }

    for (int32_t iy = 0; iy < totalLat; ++iy) {
        for (int32_t ix = 0; ix < radialSegs; ++ix) {
            const uint32_t a = base + static_cast<uint32_t>(iy * stride + ix + 1);
            const uint32_t b = base + static_cast<uint32_t>(iy * stride + ix);
            const uint32_t c = base + static_cast<uint32_t>((iy + 1) * stride + ix);
            const uint32_t d = base + static_cast<uint32_t>((iy + 1) * stride + ix + 1);
            pushTri(a, b, d);
            pushTri(b, c, d);
        }
    }
}

void AgentMeshKernel::appendTorusArc(
    float majorR, float minorR, int32_t radialSegs, int32_t tubularSegs,
    float arcAngle,
    const Mat4f& xform,
    uint32_t hexColor
) noexcept {
    const uint32_t base = static_cast<uint32_t>(outVertCount);
    const int32_t stride = tubularSegs + 1;
    for (int32_t j = 0; j <= radialSegs; ++j) {
        const float vj = static_cast<float>(j) / static_cast<float>(radialSegs);
        const float v = vj * TWO_PI;
        const float cv = cosf_det(v), sv = sinf_det(v);
        for (int32_t i = 0; i <= tubularSegs; ++i) {
            const float ui = static_cast<float>(i) / static_cast<float>(tubularSegs);
            const float u = ui * arcAngle;
            const float cu = cosf_det(u), su = sinf_det(u);
            const float rr = majorR + minorR * cv;
            float px, py, pz, tnx, tny, tnz;
            transformPoint(xform.m, rr * cu, rr * su, minorR * sv, px, py, pz);
            transformNormal(xform.m, cv * cu, cv * su, sv, tnx, tny, tnz);
            pushVertex(px, py, pz, tnx, tny, tnz, ui, vj, hexColor, 0.0f);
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

void AgentMeshKernel::appendSculptedExtrude(
    const float* zyPoints, int32_t pointCount,
    float totalWidth,
    float bevelThickness, float bevelSize,
    float taperTopWidthRatio, float taperBottomWidthRatio,
    float noseTaperRatio, float roofCrown,
    uint32_t hexColor
) noexcept {
    if (pointCount < 3 || pointCount > 16) return;

    float cz = 0.0f, cy = 0.0f;
    float minY = 1e9f, maxY = -1e9f, minZ = 1e9f, maxZ = -1e9f;
    for (int32_t i = 0; i < pointCount; ++i) {
        const float pz = zyPoints[i * 2 + 0];
        const float py = zyPoints[i * 2 + 1];
        cz += pz;
        cy += py;
        if (py < minY) minY = py;
        if (py > maxY) maxY = py;
        if (pz < minZ) minZ = pz;
        if (pz > maxZ) maxZ = pz;
    }
    cz /= static_cast<float>(pointCount);
    cy /= static_cast<float>(pointCount);

    // Outward 2D polygon offsets for smooth chamfered bevel
    float outZ[16];
    float outY[16];
    for (int32_t i = 0; i < pointCount; ++i) {
        const float dz = zyPoints[i * 2 + 0] - cz;
        const float dy = zyPoints[i * 2 + 1] - cy;
        const float len = sqrtf_fast(dz * dz + dy * dy);
        const float inv = (len > 1e-4f) ? (1.0f / len) : 1.0f;
        outZ[i] = dz * inv;
        outY[i] = dy * inv;
    }

    const float innerHalfX = maxf(0.04f, (totalWidth - bevelThickness * 2.0f) * 0.5f);
    const float halfX = innerHalfX + bevelThickness;
    const float outerMinY = minY - bevelSize;
    const float outerMaxY = maxY + bevelSize;
    const float spanY = maxf(0.05f, outerMaxY - outerMinY);
    const float midZ = (minZ + maxZ) * 0.5f;
    const float halfSpanZ = maxf(0.1f, (maxZ - minZ) * 0.5f + bevelSize);
    const float halfSpanX = maxf(0.1f, halfX);

    auto sculptPt = [&](float lx, float ly, float lz, float& ox, float& oy, float& oz) {
        const float ty = clampf((ly - outerMinY) / spanY, 0.0f, 1.0f);
        const float tz = clampf(absf(lz - midZ) / halfSpanZ, 0.0f, 1.0f);
        const float tx = clampf(absf(lx) / halfSpanX, 0.0f, 1.0f);
        const float widthScaleY = lerpf(taperBottomWidthRatio, taperTopWidthRatio, ty);
        const float endRounding = lerpf(1.0f, noseTaperRatio, pow24_approx(tz));
        ox = lx * widthScaleY * endRounding;
        oy = ly;
        if (roofCrown > 0.0f && ty > 0.72f) {
            const float crownStrength = (ty - 0.72f) / 0.28f;
            oy += roofCrown * crownStrength * (1.0f - tx * tx);
        }
        oz = lz;
    };

    // 4-ring bevel strip around X: [ -halfX (flat cap edge), -innerHalfX (main body left), +innerHalfX (main body right), +halfX (right cap edge) ]
    const float ringX[4] = {-halfX, -innerHalfX, innerHalfX, halfX};
    const float ringScale[4] = {0.0f, bevelSize, bevelSize, 0.0f};

    const int32_t vertStart = outVertCount;
    const int32_t idxStart = outIndexCount;

    uint32_t ringBase[4];
    for (int32_t r = 0; r < 4; ++r) {
        ringBase[r] = static_cast<uint32_t>(outVertCount);
        for (int32_t i = 0; i < pointCount; ++i) {
            const float pz = zyPoints[i * 2 + 0] + outZ[i] * ringScale[r];
            const float py = zyPoints[i * 2 + 1] + outY[i] * ringScale[r];
            float sx, sy, sz;
            sculptPt(ringX[r], py, pz, sx, sy, sz);
            pushVertex(sx, sy, sz, 0.0f, 1.0f, 0.0f, sz * 0.25f, sy * 0.25f, hexColor, 0.0f);
        }
    }

    // Perimeter quads between rings (winding CCW outward relative to centroid)
    // Check 2D polygon signed area in (Z, Y) to orient consistently
    float area2 = 0.0f;
    for (int32_t i = 0; i < pointCount; ++i) {
        const int32_t j = (i + 1) % pointCount;
        area2 += zyPoints[i * 2 + 0] * zyPoints[j * 2 + 1] - zyPoints[j * 2 + 0] * zyPoints[i * 2 + 1];
    }
    const bool flipPerim = (area2 < 0.0f);

    for (int32_t r = 0; r < 3; ++r) {
        for (int32_t i = 0; i < pointCount; ++i) {
            const int32_t ni = (i + 1) % pointCount;
            const uint32_t a = ringBase[r] + static_cast<uint32_t>(i);
            const uint32_t b = ringBase[r] + static_cast<uint32_t>(ni);
            const uint32_t c = ringBase[r + 1] + static_cast<uint32_t>(ni);
            const uint32_t d = ringBase[r + 1] + static_cast<uint32_t>(i);
            if (!flipPerim) {
                pushTri(a, d, c);
                pushTri(a, c, b);
            } else {
                pushTri(a, b, c);
                pushTri(a, c, d);
            }
        }
    }

    // Left (-X) & Right (+X) star caps around centroid
    float cxL, cyL, czL, cxR, cyR, czR;
    sculptPt(-halfX, cy, cz, cxL, cyL, czL);
    sculptPt(halfX, cy, cz, cxR, cyR, czR);
    const uint32_t capL = static_cast<uint32_t>(pushVertex(cxL, cyL, czL, -1.0f, 0.0f, 0.0f, 0.5f, 0.5f, hexColor, 0.0f));
    const uint32_t capR = static_cast<uint32_t>(pushVertex(cxR, cyR, czR, 1.0f, 0.0f, 0.0f, 0.5f, 0.5f, hexColor, 0.0f));
    for (int32_t i = 0; i < pointCount; ++i) {
        const int32_t ni = (i + 1) % pointCount;
        if (!flipPerim) {
            pushTri(capL, ringBase[0] + static_cast<uint32_t>(i), ringBase[0] + static_cast<uint32_t>(ni));
            pushTri(capR, ringBase[3] + static_cast<uint32_t>(ni), ringBase[3] + static_cast<uint32_t>(i));
        } else {
            pushTri(capL, ringBase[0] + static_cast<uint32_t>(ni), ringBase[0] + static_cast<uint32_t>(i));
            pushTri(capR, ringBase[3] + static_cast<uint32_t>(i), ringBase[3] + static_cast<uint32_t>(ni));
        }
    }

    recomputeNormalsRange(vertStart, idxStart);
}

void AgentMeshKernel::appendTaperedPillarPair(
    float xBottom, float xTop,
    float yBottom, float yTop,
    float zBottom, float zTop,
    float thicknessZ, float thicknessX,
    uint32_t hexColor
) noexcept {
    for (int side = -1; side <= 1; side += 2) {
        const float p0x = static_cast<float>(side) * xBottom;
        const float p1x = static_cast<float>(side) * xTop;
        const float dx = p1x - p0x;
        const float dy = yTop - yBottom;
        const float dz = zTop - zBottom;
        const float len = maxf(0.05f, sqrtf_fast(dx * dx + dy * dy + dz * dz));
        const float inv = 1.0f / len;
        const float ux = dx * inv, uy = dy * inv, uz = dz * inv;

        // Orthonormal basis with Y axis = (ux, uy, uz)
        float fx = 0.0f, fy = -uz, fz = uy; // cross((1,0,0), u) = (0, -uz, uy)
        const float fLen = sqrtf_fast(fx * fx + fy * fy + fz * fz);
        if (fLen > 1e-4f) {
            fx /= fLen; fy /= fLen; fz /= fLen;
        } else {
            fx = 0.0f; fy = 0.0f; fz = 1.0f;
        }
        const float rx = uy * fz - uz * fy;
        const float ry = uz * fx - ux * fz;
        const float rz = ux * fy - uy * fx;

        Mat4f xf = matIdentity();
        xf.m[0] = rx; xf.m[1] = ry; xf.m[2] = rz;
        xf.m[4] = ux; xf.m[5] = uy; xf.m[6] = uz;
        xf.m[8] = fx; xf.m[9] = fy; xf.m[10] = fz;
        xf.m[12] = (p0x + p1x) * 0.5f;
        xf.m[13] = (yBottom + yTop) * 0.5f;
        xf.m[14] = (zBottom + zTop) * 0.5f;

        appendBox(thicknessX, len, thicknessZ, xf, hexColor, 0.0f);
    }
}

void AgentMeshKernel::appendWheel(
    float x, float y, float z,
    float tireRadius, float tireWidth,
    int32_t isRightSide, int32_t emitRimPart
) noexcept {
    const float sign = isRightSide ? -1.0f : 1.0f;
    if (!emitRimPart) {
        // Matte charcoal tire + recessed brake cavity
        appendCylinder(
            tireRadius, tireRadius, tireWidth, 16,
            matMul(matTranslate(x, y, z), matRotateZ(HALF_PI)),
            VEHICLE_TIRE_RUBBER_HEX, 0.0f
        );
        appendCylinder(
            tireRadius * 0.62f, tireRadius * 0.62f, tireWidth + 0.008f, 12,
            matMul(matTranslate(x + sign * 0.002f, y, z), matRotateZ(HALF_PI)),
            0x222831, 0.0f
        );
    } else {
        const float rimR = tireRadius * 0.60f;
        appendCylinder(
            rimR, rimR * 0.96f, tireWidth + 0.015f, 14,
            matMul(matTranslate(x + sign * 0.005f, y, z), matRotateZ(HALF_PI)),
            VEHICLE_RIM_ALLOY_HEX, 0.0f
        );
        for (int32_t s = 0; s < 5; ++s) {
            const float ang = (static_cast<float>(s) / 5.0f) * TWO_PI;
            const Mat4f spXf = matMul(matTranslate(x + sign * (tireWidth * 0.5f + 0.007f), y, z), matRotateX(ang));
            appendBox(0.018f, rimR * 1.62f, 0.036f, spXf, 0x6c7988, 0.0f);
        }
        appendCylinder(
            tireRadius * 0.21f, tireRadius * 0.21f, tireWidth + 0.026f, 10,
            matMul(matTranslate(x + sign * 0.008f, y, z), matRotateZ(HALF_PI)),
            VEHICLE_HUB_CAP_HEX, 0.0f
        );
    }
}

int32_t AgentMeshKernel::buildVehiclePart(int32_t archetypeId, int32_t partId) noexcept {
    reset();
    if (archetypeId < 0 || archetypeId > 3 || partId < 0 || partId > 5) return 0;

    const VehicleSpecC& spec = VEHICLE_SPECS[archetypeId];
    const float halfL = spec.length * 0.5f;
    const float halfW = spec.width * 0.5f;
    const float gc = spec.groundClearance;
    const float wheelR = spec.tireRadius;
    const float wheelW = spec.tireWidth;
    const float frontAxleZ = spec.wheelbase * 0.5f;
    const float rearAxleZ = -spec.wheelbase * 0.5f;

    if (partId == VEHICLE_PART_SHADOW) {
        const float hw = spec.width * 1.12f * 0.5f;
        const float hl = spec.length * 1.08f * 0.5f;
        const float y = 0.025f;
        pushVertex(-hw, y,  hl, 0.0f, 1.0f, 0.0f, 0.0f, 0.0f, 0xffffff, 0.0f);
        pushVertex( hw, y,  hl, 0.0f, 1.0f, 0.0f, 1.0f, 0.0f, 0xffffff, 0.0f);
        pushVertex( hw, y, -hl, 0.0f, 1.0f, 0.0f, 1.0f, 1.0f, 0xffffff, 0.0f);
        pushVertex(-hw, y, -hl, 0.0f, 1.0f, 0.0f, 0.0f, 1.0f, 0xffffff, 0.0f);
        pushTri(0, 1, 2);
        pushTri(0, 2, 3);
        return outIndexCount;
    }

    auto emitMirrors = [&](float zPos, float yPos, float spanX) {
        for (int s = -1; s <= 1; s += 2) {
            const float sf = static_cast<float>(s);
            if (partId == VEHICLE_PART_TRIM_WHEEL) {
                appendBox(0.08f, 0.036f, 0.055f, matTranslate(sf * (spanX + 0.03f), yPos, zPos), 0x1e242b);
            } else if (partId == VEHICLE_PART_BODY) {
                appendBox(0.11f, 0.075f, 0.11f, matTranslate(sf * (spanX + 0.085f), yPos + 0.015f, zPos - 0.012f), 0xffffff);
            }
        }
    };

    auto emitWheelWells = [&](float archRadius, float bodyHalfW) {
        if (partId != VEHICLE_PART_TRIM_WHEEL) return;
        const float azList[2] = {frontAxleZ, rearAxleZ};
        for (int a = 0; a < 2; ++a) {
            const float az = azList[a];
            for (int s = -1; s <= 1; s += 2) {
                const float sf = static_cast<float>(s);
                const Mat4f cavXf = matMul(
                    matTranslate(sf * (bodyHalfW - 0.15f), wheelR, az),
                    matRotateZ(HALF_PI)
                );
                appendCylinder(archRadius, archRadius, 0.28f, 14, cavXf, 0x12161c, 0.0f, 0, 0.0f, PI);

                const Mat4f rimXf = matMul(matTranslate(sf * (bodyHalfW - 0.01f), wheelR + 0.01f, az), matRotateY(HALF_PI));
                appendTorusArc(archRadius + 0.01f, 0.022f, 6, 12, PI, rimXf, 0x1e242b);
            }
        }
    };

    auto emitGrille = [&](float w, float h, float yCenter, float zFront) {
        if (partId != VEHICLE_PART_TRIM_WHEEL) return;
        appendBox(w, h, 0.07f, matTranslate(0.0f, yCenter, zFront - 0.02f), 0x161b22);
        for (int s = 0; s < 3; ++s) {
            const float sy = yCenter - h * 0.3f + (static_cast<float>(s) * 0.5f) * (h * 0.6f);
            appendBox(w * 0.94f, 0.018f, 0.035f, matTranslate(0.0f, sy, zFront + 0.012f), 0x2c3540);
        }
    };

    if (archetypeId == VEHICLE_HATCHBACK) {
        const float beltY = 0.87f;
        const float roofY = spec.height - 0.04f;
        const float cabinBaseW = spec.width - 0.14f;
        const float roofW = cabinBaseW * 0.82f;
        const float wsBaseZ = halfL - 0.68f, wsTopZ = halfL - 1.16f;
        const float rearBaseZ = -halfL + 0.26f, rearTopZ = -halfL + 0.56f;

        if (partId == VEHICLE_PART_BODY) {
            const float lowerPts[16] = {
                -halfL + 0.08f, gc + 0.03f,
                 halfL - 0.08f, gc + 0.03f,
                 halfL + 0.01f, gc + 0.22f,
                 halfL - 0.04f, 0.66f,
                 halfL - 0.64f, beltY + 0.01f,
                -halfL + 0.24f, beltY + 0.05f,
                -halfL + 0.04f, 0.78f,
                -halfL - 0.01f, gc + 0.22f,
            };
            appendSculptedExtrude(lowerPts, 8, spec.width - 0.04f, 0.055f, 0.045f, 0.94f, 0.96f, 0.92f, 0.0f, 0xffffff);
            const float roofPts[8] = {
                rearTopZ - 0.04f, roofY - 0.085f,
                wsTopZ + 0.03f,   roofY - 0.085f,
                wsTopZ - 0.06f,   roofY,
                rearTopZ + 0.06f, roofY,
            };
            appendSculptedExtrude(roofPts, 4, roofW + 0.05f, 0.04f, 0.035f, 0.94f, 1.0f, 0.94f, 0.035f, 0xffffff);
            appendBox(roofW * 0.96f, 0.055f, 0.16f, matTranslate(0.0f, roofY - 0.01f, rearTopZ - 0.07f), 0xffffff);
        } else if (partId == VEHICLE_PART_GLASS) {
            const float glassPts[8] = {
                rearBaseZ, beltY - 0.02f,
                wsBaseZ,   beltY - 0.02f,
                wsTopZ,    roofY - 0.06f,
                rearTopZ,  roofY - 0.05f,
            };
            appendSculptedExtrude(glassPts, 4, cabinBaseW, 0.025f, 0.02f, 0.82f, 1.0f, 0.96f, 0.0f, 0xffffff);
        } else if (partId == VEHICLE_PART_TRIM_WHEEL) {
            const float xB = cabinBaseW * 0.505f, xT = roofW * 0.505f;
            appendTaperedPillarPair(xB, xT, beltY, roofY - 0.06f, wsBaseZ, wsTopZ, 0.075f, 0.045f, 0x1e242b);
            appendTaperedPillarPair(xB * 0.99f, xT * 0.99f, beltY, roofY - 0.06f, -0.06f, -0.08f, 0.085f, 0.04f, 0x1e242b);
            appendTaperedPillarPair(xB, xT, beltY + 0.02f, roofY - 0.05f, rearBaseZ + 0.02f, rearTopZ, 0.13f, 0.048f, 0x1e242b);
            appendBox(spec.width * 0.88f, 0.11f, 0.14f, matTranslate(0.0f, gc + 0.07f, halfL - 0.03f), 0x1e242b);
            appendBox(spec.width * 0.86f, 0.13f, 0.14f, matTranslate(0.0f, gc + 0.09f, -halfL + 0.03f), 0x1e242b);
        } else if (partId == VEHICLE_PART_LIGHTS) {
            for (int s = -1; s <= 1; s += 2) {
                const float sf = static_cast<float>(s);
                appendBox(0.28f, 0.11f, 0.06f, matTranslate(sf * (halfW - 0.27f), 0.62f, halfL - 0.02f), 0xfff3d1);
                appendBox(0.26f, 0.13f, 0.06f, matTranslate(sf * (halfW - 0.25f), 0.77f, -halfL + 0.01f), 0xdc3545);
            }
            appendBox(0.32f, 0.035f, 0.05f, matTranslate(0.0f, roofY - 0.04f, rearTopZ - 0.11f), 0xdc3545);
        }
        emitMirrors(wsBaseZ - 0.08f, beltY + 0.05f, halfW - 0.07f);
        emitWheelWells(wheelR + 0.055f, halfW - 0.03f);
        emitGrille(spec.width * 0.56f, 0.21f, gc + 0.27f, halfL - 0.01f);
    } else if (archetypeId == VEHICLE_MPV) {
        const float beltY = 0.96f;
        const float roofY = spec.height - 0.04f;
        const float cabinBaseW = spec.width - 0.14f;
        const float roofW = cabinBaseW * 0.82f;
        const float wsBaseZ = halfL - 0.92f, wsTopZ = halfL - 1.44f;
        const float rearBaseZ = -halfL + 0.19f, rearTopZ = -halfL + 0.42f;

        if (partId == VEHICLE_PART_BODY) {
            const float lowerPts[16] = {
                -halfL + 0.08f, gc + 0.03f,
                 halfL - 0.08f, gc + 0.03f,
                 halfL + 0.03f, gc + 0.23f,
                 halfL - 0.04f, 0.76f,
                 halfL - 0.88f, beltY + 0.01f,
                -halfL + 0.16f, beltY + 0.03f,
                -halfL + 0.03f, 0.82f,
                -halfL - 0.02f, gc + 0.23f,
            };
            appendSculptedExtrude(lowerPts, 8, spec.width - 0.04f, 0.055f, 0.045f, 0.95f, 0.96f, 0.93f, 0.0f, 0xffffff);
            const float roofPts[8] = {
                rearTopZ - 0.04f, roofY - 0.085f,
                wsTopZ + 0.03f,   roofY - 0.085f,
                wsTopZ - 0.07f,   roofY,
                rearTopZ + 0.05f, roofY,
            };
            appendSculptedExtrude(roofPts, 4, roofW + 0.05f, 0.04f, 0.035f, 0.95f, 1.0f, 0.94f, 0.038f, 0xffffff);
        } else if (partId == VEHICLE_PART_GLASS) {
            const float glassPts[8] = {
                rearBaseZ, beltY - 0.02f,
                wsBaseZ,   beltY - 0.02f,
                wsTopZ,    roofY - 0.06f,
                rearTopZ,  roofY - 0.05f,
            };
            appendSculptedExtrude(glassPts, 4, cabinBaseW, 0.025f, 0.02f, 0.82f, 1.0f, 0.96f, 0.0f, 0xffffff);
        } else if (partId == VEHICLE_PART_TRIM_WHEEL) {
            const float xB = cabinBaseW * 0.505f, xT = roofW * 0.505f;
            appendTaperedPillarPair(xB, xT, beltY, roofY - 0.06f, wsBaseZ, wsTopZ, 0.08f, 0.045f, 0x1e242b);
            appendTaperedPillarPair(xB * 0.99f, xT * 0.99f, beltY, roofY - 0.06f, 0.30f, 0.28f, 0.085f, 0.04f, 0x1e242b);
            appendTaperedPillarPair(xB * 0.99f, xT * 0.99f, beltY, roofY - 0.06f, -0.72f, -0.72f, 0.09f, 0.04f, 0x1e242b);
            appendTaperedPillarPair(xB, xT, beltY + 0.01f, roofY - 0.05f, rearBaseZ + 0.02f, rearTopZ, 0.14f, 0.048f, 0x1e242b);
            for (int s = -1; s <= 1; s += 2) {
                const float sf = static_cast<float>(s);
                appendBox(0.045f, 0.045f, 2.05f, matTranslate(sf * (roofW * 0.44f), roofY + 0.032f, -0.35f), 0x3f4a57);
                appendBox(0.05f, 0.09f, spec.wheelbase - wheelR * 2.25f, matTranslate(sf * (halfW - 0.03f), gc + 0.055f, 0.0f), 0x1e242b);
            }
            appendBox(spec.width * 0.92f, 0.13f, 0.16f, matTranslate(0.0f, gc + 0.09f, halfL - 0.01f), 0x242c36);
            appendBox(spec.width * 0.90f, 0.14f, 0.15f, matTranslate(0.0f, gc + 0.10f, -halfL + 0.01f), 0x242c36);
        } else if (partId == VEHICLE_PART_LIGHTS) {
            for (int s = -1; s <= 1; s += 2) {
                const float sf = static_cast<float>(s);
                appendBox(0.32f, 0.12f, 0.07f, matTranslate(sf * (halfW - 0.28f), 0.72f, halfL), 0xfff3d1);
                appendBox(0.28f, 0.15f, 0.06f, matTranslate(sf * (halfW - 0.25f), 0.86f, -halfL), 0xdc3545);
            }
            appendBox(0.38f, 0.038f, 0.05f, matTranslate(0.0f, roofY - 0.04f, rearTopZ - 0.08f), 0xdc3545);
        }
        emitMirrors(wsBaseZ - 0.08f, beltY + 0.07f, halfW - 0.06f);
        emitWheelWells(wheelR + 0.065f, halfW - 0.03f);
        emitGrille(spec.width * 0.62f, 0.27f, gc + 0.35f, halfL);
    } else if (archetypeId == VEHICLE_SEDAN) {
        const float beltY = 0.85f;
        const float roofY = spec.height - 0.035f;
        const float cabinBaseW = spec.width - 0.16f;
        const float roofW = cabinBaseW * 0.82f;
        const float wsBaseZ = halfL - 1.16f, wsTopZ = halfL - 1.80f;
        const float rearBaseZ = -halfL + 0.88f, rearTopZ = -halfL + 1.54f;

        if (partId == VEHICLE_PART_BODY) {
            const float lowerPts[16] = {
                -halfL + 0.08f, gc + 0.03f,
                 halfL - 0.08f, gc + 0.03f,
                 halfL + 0.03f, gc + 0.19f,
                 halfL - 0.04f, 0.64f,
                 halfL - 1.12f, beltY,
                -halfL + 0.82f, beltY + 0.03f,
                -halfL + 0.04f, 0.80f,
                -halfL - 0.01f, gc + 0.21f,
            };
            appendSculptedExtrude(lowerPts, 8, spec.width - 0.04f, 0.055f, 0.045f, 0.94f, 0.96f, 0.91f, 0.0f, 0xffffff);
            const float roofPts[8] = {
                rearTopZ - 0.04f, roofY - 0.08f,
                wsTopZ + 0.03f,   roofY - 0.08f,
                wsTopZ - 0.08f,   roofY,
                rearTopZ + 0.08f, roofY,
            };
            appendSculptedExtrude(roofPts, 4, roofW + 0.04f, 0.038f, 0.032f, 0.93f, 1.0f, 0.94f, 0.035f, 0xffffff);
        } else if (partId == VEHICLE_PART_GLASS) {
            const float glassPts[8] = {
                rearBaseZ, beltY - 0.02f,
                wsBaseZ,   beltY - 0.02f,
                wsTopZ,    roofY - 0.05f,
                rearTopZ,  roofY - 0.05f,
            };
            appendSculptedExtrude(glassPts, 4, cabinBaseW, 0.025f, 0.02f, 0.82f, 1.0f, 0.95f, 0.0f, 0xffffff);
        } else if (partId == VEHICLE_PART_TRIM_WHEEL) {
            const float xB = cabinBaseW * 0.505f, xT = roofW * 0.505f;
            appendTaperedPillarPair(xB, xT, beltY, roofY - 0.05f, wsBaseZ, wsTopZ, 0.075f, 0.042f, 0x1e242b);
            appendTaperedPillarPair(xB * 0.99f, xT * 0.99f, beltY, roofY - 0.05f, -0.06f, -0.08f, 0.085f, 0.04f, 0x1e242b);
            appendTaperedPillarPair(xB, xT, beltY + 0.01f, roofY - 0.05f, rearBaseZ, rearTopZ, 0.11f, 0.045f, 0x1e242b);
            appendBox(spec.width * 0.88f, 0.09f, 0.13f, matTranslate(0.0f, gc + 0.06f, halfL - 0.02f), 0x1e242b);
            appendBox(spec.width * 0.86f, 0.12f, 0.13f, matTranslate(0.0f, gc + 0.08f, -halfL + 0.02f), 0x1e242b);
        } else if (partId == VEHICLE_PART_LIGHTS) {
            for (int s = -1; s <= 1; s += 2) {
                const float sf = static_cast<float>(s);
                appendBox(0.36f, 0.085f, 0.07f, matTranslate(sf * (halfW - 0.29f), 0.60f, halfL), 0xfff3d1);
                appendBox(0.38f, 0.095f, 0.06f, matTranslate(sf * (halfW - 0.29f), 0.74f, -halfL + 0.01f), 0xdc3545);
            }
            appendBox(0.36f, 0.032f, 0.05f, matTranslate(0.0f, beltY + 0.04f, rearBaseZ + 0.04f), 0xdc3545);
        }
        emitMirrors(wsBaseZ - 0.08f, beltY + 0.05f, halfW - 0.06f);
        emitWheelWells(wheelR + 0.055f, halfW - 0.03f);
        emitGrille(spec.width * 0.64f, 0.19f, gc + 0.24f, halfL + 0.01f);
    } else {
        // 3 SHUTTLE
        const float beltY = 1.20f;
        const float roofY = spec.height - 0.05f;
        const float cabinBaseW = spec.width - 0.10f;
        const float roofW = cabinBaseW * 0.88f;
        const float wsBaseZ = halfL - 0.08f, wsTopZ = halfL - 0.42f;
        const float rearBaseZ = -halfL + 0.10f, rearTopZ = -halfL + 0.20f;

        if (partId == VEHICLE_PART_BODY) {
            const float lowerPts[12] = {
                -halfL + 0.08f, gc + 0.02f,
                 halfL - 0.08f, gc + 0.02f,
                 halfL + 0.02f, gc + 0.24f,
                 halfL - 0.04f, beltY + 0.02f,
                -halfL + 0.04f, beltY + 0.02f,
                -halfL - 0.01f, gc + 0.23f,
            };
            appendSculptedExtrude(lowerPts, 6, spec.width - 0.04f, 0.055f, 0.045f, 0.98f, 0.98f, 0.96f, 0.0f, 0xffffff);
            const float roofPts[8] = {
                rearTopZ - 0.04f, roofY - 0.18f,
                wsTopZ + 0.04f,   roofY - 0.18f,
                wsTopZ - 0.12f,   roofY,
                rearTopZ + 0.08f, roofY,
            };
            appendSculptedExtrude(roofPts, 4, roofW + 0.06f, 0.045f, 0.04f, 0.96f, 1.0f, 0.94f, 0.045f, 0xffffff);
        } else if (partId == VEHICLE_PART_GLASS) {
            const float glassPts[8] = {
                rearBaseZ, beltY - 0.02f,
                wsBaseZ,   beltY - 0.02f,
                wsTopZ,    roofY - 0.16f,
                rearTopZ,  roofY - 0.15f,
            };
            appendSculptedExtrude(glassPts, 4, cabinBaseW, 0.025f, 0.02f, 0.88f, 1.0f, 0.97f, 0.0f, 0xffffff);
        } else if (partId == VEHICLE_PART_TRIM_WHEEL) {
            appendBox(1.18f, 0.15f, 1.85f, matTranslate(0.0f, roofY + 0.075f, -0.25f), 0xc2cbd4);
            const float xB = cabinBaseW * 0.504f, xT = roofW * 0.504f;
            appendTaperedPillarPair(xB, xT, beltY, roofY - 0.16f, wsBaseZ - 0.03f, wsTopZ, 0.11f, 0.045f, 0x1e242b);
            appendTaperedPillarPair(xB, xT, beltY, roofY - 0.15f, rearBaseZ + 0.03f, rearTopZ, 0.13f, 0.045f, 0x1e242b);
            const float pzs[4] = {1.70f, 0.58f, -0.54f, -1.66f};
            for (int i = 0; i < 4; ++i) {
                appendTaperedPillarPair(xB, xT, beltY, roofY - 0.16f, pzs[i], pzs[i], 0.08f, 0.04f, 0x1e242b);
            }
            for (int s = -1; s <= 1; s += 2) {
                appendBox(0.035f, 0.14f, spec.length - 0.44f, matTranslate(static_cast<float>(s) * (halfW - 0.015f), beltY - 0.18f, 0.0f), 0x23395b);
            }
            appendBox(spec.width * 0.94f, 0.18f, 0.16f, matTranslate(0.0f, gc + 0.10f, halfL - 0.01f), 0x1e242b);
            appendBox(spec.width * 0.93f, 0.18f, 0.16f, matTranslate(0.0f, gc + 0.10f, -halfL + 0.01f), 0x1e242b);
            appendBox(1.34f, 0.21f, 0.08f, matTranslate(0.0f, roofY - 0.22f, wsTopZ + 0.05f), 0x151a22);
        } else if (partId == VEHICLE_PART_LIGHTS) {
            for (int s = -1; s <= 1; s += 2) {
                const float sf = static_cast<float>(s);
                appendBox(0.30f, 0.15f, 0.07f, matTranslate(sf * (halfW - 0.30f), gc + 0.39f, halfL), 0xfff3d1);
                appendBox(0.22f, 0.28f, 0.06f, matTranslate(sf * (halfW - 0.24f), gc + 0.54f, -halfL), 0xdc3545);
            }
            appendBox(1.14f, 0.11f, 0.05f, matTranslate(0.0f, roofY - 0.22f, wsTopZ + 0.08f), 0xfde68a);
        }
        emitMirrors(halfL - 0.14f, beltY + 0.16f, halfW - 0.04f);
        emitWheelWells(wheelR + 0.075f, halfW - 0.03f);
        emitGrille(spec.width * 0.70f, 0.32f, gc + 0.35f, halfL);
    }

    // Emit 4 realistic wheels on TRIM_WHEEL or RIM pass (tire center = wheelR -> tire bottom = 0.000m!)
    if (partId == VEHICLE_PART_TRIM_WHEEL || partId == VEHICLE_PART_RIM) {
        const float trackHalfX = halfW - wheelW * 0.46f;
        const int32_t emitRim = (partId == VEHICLE_PART_RIM) ? 1 : 0;
        appendWheel( trackHalfX, wheelR, frontAxleZ, wheelR, wheelW, 0, emitRim);
        appendWheel(-trackHalfX, wheelR, frontAxleZ, wheelR, wheelW, 1, emitRim);
        appendWheel( trackHalfX, wheelR, rearAxleZ,  wheelR, wheelW, 0, emitRim);
        appendWheel(-trackHalfX, wheelR, rearAxleZ,  wheelR, wheelW, 1, emitRim);
    }

    return outIndexCount;
}

int32_t AgentMeshKernel::buildPedestrianPart(int32_t partId) noexcept {
    reset();

    if (partId == PED_PART_TORSO_HEAD) {
        appendCylinder(0.118f, 0.125f, 0.09f, 10, matMul(matTranslate(0.0f, 0.015f, 0.0f), matScale(1.12f, 1.0f, 0.74f)), BELT_DARK_HEX, 0.0f);
        appendCylinder(0.142f, 0.132f, 0.27f, 12, matMul(matTranslate(0.0f, 0.165f, 0.0f), matScale(1.18f, 1.0f, 0.76f)), 0xffffff, 1.0f);
        appendCylinder(0.152f, 0.142f, 0.22f, 12, matMul(matTranslate(0.0f, 0.39f,  0.0f), matScale(1.20f, 1.0f, 0.75f)), 0xffffff, 1.0f);

        const Mat4f shoulderXf = matMul(
            matTranslate(0.0f, 0.475f, 0.0f),
            matMul(matScale(1.0f, 0.84f, 0.88f), matRotateZ(HALF_PI))
        );
        appendCapsule(0.068f, 0.205f, 5, 10, shoulderXf, 0xffffff, 1.0f);
        appendCylinder(0.068f, 0.080f, 0.045f, 10, matTranslate(0.0f, 0.545f, 0.0f), 0xf4f4f6, 1.0f);
        appendCylinder(0.048f, 0.054f, 0.085f, 10, matTranslate(0.0f, 0.585f, 0.0f), SKIN_TONE_HEX, 0.0f);

        appendSphere(0.10f, 12, 10, matMul(matTranslate(0.0f, 0.705f, 0.008f), matScale(0.92f, 1.08f, 0.98f)), SKIN_TONE_HEX, 0.0f);
        appendSphere(0.104f, 12, 8, matMul(matTranslate(0.0f, 0.712f, -0.004f), matScale(0.95f, 1.04f, 1.02f)), HAIR_DARK_HEX, 0.0f, 0.0f, TWO_PI, 0.0f, PI * 0.60f);
        appendSphere(0.094f, 10, 8, matMul(matTranslate(0.0f, 0.688f, -0.028f), matScale(0.94f, 0.96f, 0.85f)), HAIR_DARK_HEX, 0.0f, 0.0f, TWO_PI, PI * 0.22f, PI * 0.62f);
        return outIndexCount;
    }

    auto emitUpperArm = [&](const Mat4f& parentXf) {
        appendSphere(0.056f, 8, 7, matMul(parentXf, matTranslate(0.0f, -0.01f, 0.0f)), 0xffffff, 1.0f);
        appendCylinder(0.054f, 0.046f, 0.22f, 10, matMul(parentXf, matTranslate(0.0f, -0.115f, 0.0f)), 0xffffff, 1.0f);
        appendCylinder(0.042f, 0.038f, 0.08f, 8,  matMul(parentXf, matTranslate(0.0f, -0.245f, 0.0f)), SKIN_TONE_HEX, 0.0f);
    };

    auto emitForearm = [&](const Mat4f& parentXf) {
        appendSphere(0.039f, 8, 6, parentXf, SKIN_TONE_HEX, 0.0f);
        appendCylinder(0.039f, 0.030f, 0.21f, 8, matMul(parentXf, matTranslate(0.0f, -0.105f, 0.0f)), SKIN_TONE_HEX, 0.0f);
        appendCapsule(0.028f, 0.042f, 4, 7, matMul(parentXf, matMul(matTranslate(0.0f, -0.23f, 0.004f), matScale(0.85f, 1.0f, 1.15f))), SKIN_TONE_HEX, 0.0f);
    };

    if (partId == PED_PART_UPPER_ARM) {
        emitUpperArm(matIdentity());
        return outIndexCount;
    }
    if (partId == PED_PART_FOREARM) {
        emitForearm(matIdentity());
        return outIndexCount;
    }
    if (partId == PED_PART_BENT_ARM) {
        emitUpperArm(matIdentity());
        emitForearm(matMul(matTranslate(0.0f, -0.28f, 0.0f), matRotateX(-0.25f)));
        return outIndexCount;
    }
    if (partId == PED_PART_THIGH) {
        appendSphere(0.072f, 8, 7, matIdentity(), 0xffffff, 1.0f);
        appendCylinder(0.072f, 0.056f, 0.41f, 10, matMul(matTranslate(0.0f, -0.21f, 0.0f), matScale(0.95f, 1.0f, 1.04f)), 0xffffff, 1.0f);
        appendSphere(0.054f, 8, 6, matTranslate(0.0f, -0.415f, 0.005f), 0xffffff, 1.0f);
        return outIndexCount;
    }
    if (partId == PED_PART_CALF_SHOE) {
        appendCylinder(0.055f, 0.042f, 0.365f, 10, matTranslate(0.0f, -0.182f, 0.0f), 0xffffff, 1.0f);
        const Mat4f upperXf = matMul(matTranslate(0.0f, -0.398f, 0.038f), matMul(matScale(1.02f, 0.78f, 1.0f), matRotateX(HALF_PI)));
        appendCapsule(0.044f, 0.115f, 5, 8, upperXf, SHOE_BODY_HEX, 0.0f);
        const Mat4f soleXf = matMul(matTranslate(0.0f, -0.425f, 0.038f), matMul(matScale(1.04f, 0.34f, 1.02f), matRotateX(HALF_PI)));
        appendCapsule(0.045f, 0.115f, 4, 8, soleXf, SHOE_SOLE_HEX, 0.0f);

        // Shift sole bottom precisely to -0.440m (CALF_SHOE_LENGTH_M)
        float minY = 1e9f;
        for (int32_t v = 0; v < outVertCount; ++v) {
            if (positions[v * 3 + 1] < minY) minY = positions[v * 3 + 1];
        }
        const float shiftY = (outVertCount > 0) ? (-0.440f - minY) : 0.0f;
        for (int32_t v = 0; v < outVertCount; ++v) {
            positions[v * 3 + 1] += shiftY;
        }
        return outIndexCount;
    }
    if (partId == PED_PART_UMBRELLA) {
        appendCylinder(0.010f, 0.010f, 0.84f, 6, matTranslate(0.16f, 0.78f, 0.10f), 0x334155, 0.0f);
        appendCylinder(0.0f, 0.54f, 0.20f, 10, matTranslate(0.16f, 1.16f, 0.10f), 0xffffff, 1.0f, 1);
        appendCylinder(0.008f, 0.016f, 0.07f, 6, matTranslate(0.16f, 1.28f, 0.10f), 0x334155, 0.0f);
        return outIndexCount;
    }

    return 0;
}

} // namespace arscity::simulation
