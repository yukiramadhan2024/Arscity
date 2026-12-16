#include "core/buildings/BuildingGeometryKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void BuildingGeometryKernel::reset() noexcept {
    outVertCount = 0;
    outIndexCount = 0;
    for (int32_t i = 0; i < MAX_SUB_RANGES; ++i) {
        rangeStart[i] = 0;
        rangeCount[i] = 0;
    }
}

int32_t BuildingGeometryKernel::pushVertex(
    float x, float y, float z,
    float nx, float ny, float nz,
    float u, float v,
    float r, float g, float b
) noexcept {
    if (outVertCount >= MAX_BLD_VERTS) return -1;
    const int32_t idx = outVertCount++;
    positions[idx * 3 + 0] = x;
    positions[idx * 3 + 1] = y;
    positions[idx * 3 + 2] = z;
    normals[idx * 3 + 0] = nx;
    normals[idx * 3 + 1] = ny;
    normals[idx * 3 + 2] = nz;
    uvs[idx * 2 + 0] = u;
    uvs[idx * 2 + 1] = v;
    colors[idx * 3 + 0] = r;
    colors[idx * 3 + 1] = g;
    colors[idx * 3 + 2] = b;
    return idx;
}

void BuildingGeometryKernel::pushTri(uint32_t a, uint32_t b, uint32_t c) noexcept {
    if (outIndexCount + 3 > MAX_BLD_INDICES) return;
    indices[outIndexCount++] = a;
    indices[outIndexCount++] = b;
    indices[outIndexCount++] = c;
}

static inline float evalContactAO(float y, float minY, float fadeH, float darkening) noexcept {
    if (fadeH <= 1e-5f || darkening <= 1e-5f) return 1.0f;
    const float h = maxf(0.0f, y - minY);
    const float t = clampf(h / fadeH, 0.0f, 1.0f);
    return lerpf(1.0f - darkening, 1.0f, t * t);
}

void BuildingGeometryKernel::pushQuad(
    float p0x, float p0y, float p0z, float u0, float v0,
    float p1x, float p1y, float p1z, float u1, float v1,
    float p2x, float p2y, float p2z, float u2, float v2,
    float p3x, float p3y, float p3z, float u3, float v3,
    float aoMinY, float aoFadeH, float aoDarkening
) noexcept {
    const float ux = p1x - p0x, uy = p1y - p0y, uz = p1z - p0z;
    const float vx = p2x - p0x, vy = p2y - p0y, vz = p2z - p0z;
    float nx = uy * vz - uz * vy;
    float ny = uz * vx - ux * vz;
    float nz = ux * vy - uy * vx;
    const float nLen = sqrtf_fast(nx * nx + ny * ny + nz * nz);
    const float invN = nLen > 1e-6f ? (1.0f / nLen) : 1.0f;
    nx *= invN;
    ny *= invN;
    nz *= invN;

    const float ao0 = evalContactAO(p0y, aoMinY, aoFadeH, aoDarkening);
    const float ao1 = evalContactAO(p1y, aoMinY, aoFadeH, aoDarkening);
    const float ao2 = evalContactAO(p2y, aoMinY, aoFadeH, aoDarkening);
    const float ao3 = evalContactAO(p3y, aoMinY, aoFadeH, aoDarkening);

    const int32_t i0 = pushVertex(p0x, p0y, p0z, nx, ny, nz, u0, v0, ao0, ao0, ao0);
    const int32_t i1 = pushVertex(p1x, p1y, p1z, nx, ny, nz, u1, v1, ao1, ao1, ao1);
    const int32_t i2 = pushVertex(p2x, p2y, p2z, nx, ny, nz, u2, v2, ao2, ao2, ao2);
    const int32_t i3 = pushVertex(p3x, p3y, p3z, nx, ny, nz, u3, v3, ao3, ao3, ao3);
    if (i0 < 0 || i1 < 0 || i2 < 0 || i3 < 0) return;

    pushTri(static_cast<uint32_t>(i0), static_cast<uint32_t>(i1), static_cast<uint32_t>(i2));
    pushTri(static_cast<uint32_t>(i0), static_cast<uint32_t>(i2), static_cast<uint32_t>(i3));
}

void BuildingGeometryKernel::emitTransformedBox(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rx, float ry, float rz,
    float uvScale,
    int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening
) noexcept {
    const float hw = w * 0.5f;
    const float hh = h * 0.5f;
    const float hd = d * 0.5f;
    const float sc = maxf(0.1f, uvScale);

    // Rotation XYZ (Euler order XYZ: R = Rx * Ry * Rz)
    const float sx = sinf_det(rx), cxr = cosf_det(rx);
    const float sy = sinf_det(ry), cyr = cosf_det(ry);
    const float sz = sinf_det(rz), czr = cosf_det(rz);

    // Column basis vectors of Euler XYZ matrix
    const float m00 = cyr * czr;
    const float m01 = -cyr * sz;
    const float m02 = sy;

    const float m10 = sx * sy * czr + cxr * sz;
    const float m11 = -sx * sy * sz + cxr * czr;
    const float m12 = -sx * cyr;

    const float m20 = -cxr * sy * czr + sx * sz;
    const float m21 = cxr * sy * sz + sx * czr;
    const float m22 = cxr * cyr;

    auto xform = [&](float lx, float ly, float lz, float& ox, float& oy, float& oz) noexcept {
        ox = m00 * lx + m01 * ly + m02 * lz + cx;
        oy = m10 * lx + m11 * ly + m12 * lz + cy;
        oz = m20 * lx + m21 * ly + m22 * lz + cz;
    };

    auto xformDir = [&](float lx, float ly, float lz, float& ox, float& oy, float& oz) noexcept {
        ox = m00 * lx + m01 * ly + m02 * lz;
        oy = m10 * lx + m11 * ly + m12 * lz;
        oz = m20 * lx + m21 * ly + m22 * lz;
    };

    struct FaceDef {
        float nx, ny, nz;
        float vx[4], vy[4], vz[4];
        float uAxis[4], vAxis[4];
    };

    const FaceDef faces[6] = {
        // +Z Front
        {0, 0, 1, {-hw, hw, hw, -hw}, {-hh, -hh, hh, hh}, {hd, hd, hd, hd}, {0, w/sc, w/sc, 0}, {0, 0, h/sc, h/sc}},
        // -Z Back
        {0, 0, -1, {hw, -hw, -hw, hw}, {-hh, -hh, hh, hh}, {-hd, -hd, -hd, -hd}, {0, w/sc, w/sc, 0}, {0, 0, h/sc, h/sc}},
        // +X Right
        {1, 0, 0, {hw, hw, hw, hw}, {-hh, -hh, hh, hh}, {hd, -hd, -hd, hd}, {0, d/sc, d/sc, 0}, {0, 0, h/sc, h/sc}},
        // -X Left
        {-1, 0, 0, {-hw, -hw, -hw, -hw}, {-hh, -hh, hh, hh}, {-hd, hd, hd, -hd}, {0, d/sc, d/sc, 0}, {0, 0, h/sc, h/sc}},
        // +Y Top
        {0, 1, 0, {-hw, hw, hw, -hw}, {hh, hh, hh, hh}, {hd, hd, -hd, -hd}, {0, w/sc, w/sc, 0}, {0, 0, d/sc, d/sc}},
        // -Y Bottom
        {0, -1, 0, {-hw, hw, hw, -hw}, {-hh, -hh, -hh, -hh}, {-hd, -hd, hd, hd}, {0, w/sc, w/sc, 0}, {0, 0, d/sc, d/sc}},
    };

    for (int f = 0; f < 6; ++f) {
        float wnx, wny, wnz;
        xformDir(faces[f].nx, faces[f].ny, faces[f].nz, wnx, wny, wnz);

        int32_t vIdx[4];
        bool ok = true;
        for (int k = 0; k < 4; ++k) {
            float px, py, pz;
            xform(faces[f].vx[k], faces[f].vy[k], faces[f].vz[k], px, py, pz);
            const float ao = applyAO ? evalContactAO(py, aoMinY, aoFadeH, aoDarkening) : 1.0f;
            vIdx[k] = pushVertex(px, py, pz, wnx, wny, wnz, faces[f].uAxis[k], faces[f].vAxis[k], ao, ao, ao);
            if (vIdx[k] < 0) ok = false;
        }
        if (ok) {
            pushTri(static_cast<uint32_t>(vIdx[0]), static_cast<uint32_t>(vIdx[1]), static_cast<uint32_t>(vIdx[2]));
            pushTri(static_cast<uint32_t>(vIdx[0]), static_cast<uint32_t>(vIdx[2]), static_cast<uint32_t>(vIdx[3]));
        }
    }
}

int32_t BuildingGeometryKernel::addWallOpening(
    float positionRatio, float width, float sillHeight, float height, int32_t isWindow
) noexcept {
    if (openingWriteCount >= MAX_WALL_OPENINGS) return -1;
    const int32_t slot = openingWriteCount++;
    wallOpenings[slot] = {positionRatio, width, sillHeight, height, isWindow};
    return slot;
}

int32_t BuildingGeometryKernel::addBoxBatchItem(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rx, float ry, float rz,
    float uvScale,
    int32_t rangeIdx,
    int32_t applyAO,
    float aoMinY,
    float aoFadeH,
    float aoDarkening
) noexcept {
    if (boxBatchWriteCount >= MAX_BATCH_BOXES) return -1;
    const int32_t slot = boxBatchWriteCount++;
    boxBatch[slot] = {w, h, d, cx, cy, cz, rx, ry, rz, uvScale, rangeIdx, applyAO, aoMinY, aoFadeH, aoDarkening};
    return slot;
}

int32_t BuildingGeometryKernel::buildBoxBatch(int32_t itemCount) noexcept {
    reset();
    const int32_t req = (itemCount < 0) ? boxBatchWriteCount : itemCount;
    const int32_t safeCount = maxi(0, mini(req, MAX_BATCH_BOXES));
    for (int32_t r = 0; r < MAX_SUB_RANGES; ++r) {
        rangeStart[r] = outIndexCount;
        for (int32_t i = 0; i < safeCount; ++i) {
            if (boxBatch[i].rangeIdx == r) {
                const BoxBatchItem& it = boxBatch[i];
                emitTransformedBox(
                    it.w, it.h, it.d,
                    it.cx, it.cy, it.cz,
                    it.rx, it.ry, it.rz,
                    it.uvScale, it.applyAO, it.aoMinY, it.aoFadeH, it.aoDarkening
                );
            }
        }
        rangeCount[r] = outIndexCount - rangeStart[r];
    }
    return outIndexCount;
}

int32_t BuildingGeometryKernel::buildSubQuadWall(
    float length,
    float baseY,
    float height,
    float thickness,
    int32_t openingCount
) noexcept {
    reset();
    if (length < 0.1f) return 0;

    const int32_t reqOps = (openingCount < 0) ? openingWriteCount : openingCount;
    const int32_t safeCount = maxi(0, mini(reqOps, MAX_WALL_OPENINGS));
    if (safeCount == 0) {
        rangeStart[0] = 0;
        emitTransformedBox(length, height, thickness, length * 0.5f, baseY + height * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, baseY, 0.35f, 0.0f);
        rangeCount[0] = outIndexCount;
        return outIndexCount;
    }

    struct ResolvedOp {
        float x0, x1, y0, y1;
        int32_t isWindow;
    };
    ResolvedOp ops[MAX_WALL_OPENINGS];
    for (int32_t i = 0; i < safeCount; ++i) {
        const float cx = wallOpenings[i].positionRatio * length;
        ops[i].x0 = maxf(0.0f, cx - wallOpenings[i].width * 0.5f);
        ops[i].x1 = minf(length, cx + wallOpenings[i].width * 0.5f);
        ops[i].y0 = wallOpenings[i].sillHeight;
        ops[i].y1 = minf(height, wallOpenings[i].sillHeight + wallOpenings[i].height);
        ops[i].isWindow = wallOpenings[i].isWindow;
    }

    // Insertion sort ascending by x0
    for (int32_t i = 1; i < safeCount; ++i) {
        const ResolvedOp key = ops[i];
        int32_t j = i - 1;
        while (j >= 0 && ops[j].x0 > key.x0) {
            ops[j + 1] = ops[j];
            --j;
        }
        ops[j + 1] = key;
    }

    // Range 0: Solid Wall Piers, Sills, Lintels
    rangeStart[0] = outIndexCount;
    float prevX = 0.0f;
    for (int32_t i = 0; i < safeCount; ++i) {
        const ResolvedOp& op = ops[i];
        if (op.x0 > prevX + 0.05f) {
            const float spanW = op.x0 - prevX;
            emitTransformedBox(spanW, height, thickness, prevX + spanW * 0.5f, baseY + height * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, baseY, 0.35f, 0.0f);
        }
        const float opW = op.x1 - op.x0;
        if (op.y0 > 0.05f) {
            emitTransformedBox(opW, op.y0, thickness, op.x0 + opW * 0.5f, baseY + op.y0 * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, baseY, 0.35f, 0.0f);
        }
        if (op.y1 < height - 0.05f) {
            const float lintelH = height - op.y1;
            emitTransformedBox(opW, lintelH, thickness, op.x0 + opW * 0.5f, baseY + op.y1 + lintelH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, baseY, 0.35f, 0.0f);
        }
        prevX = maxf(prevX, op.x1);
    }
    if (prevX < length - 0.05f) {
        const float endW = length - prevX;
        emitTransformedBox(endW, height, thickness, prevX + endW * 0.5f, baseY + height * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, baseY, 0.35f, 0.0f);
    }
    rangeCount[0] = outIndexCount - rangeStart[0];

    // Range 1: Window/Door Casings & Projecting Stone Sills
    const float frameT = 0.05f;
    const float facadeZ = thickness * 0.5f + 0.12f;
    const float frameD = 0.12f;
    const float sillProj = 0.08f;
    rangeStart[1] = outIndexCount;
    for (int32_t i = 0; i < safeCount; ++i) {
        const ResolvedOp& op = ops[i];
        const float opW = maxf(0.1f, op.x1 - op.x0);
        const float opH = maxf(0.1f, op.y1 - op.y0);
        if (op.isWindow) {
            emitTransformedBox(opW, frameT, frameD, op.x0 + opW * 0.5f, baseY + op.y1 - frameT * 0.5f, facadeZ, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            emitTransformedBox(frameT, maxf(0.05f, opH - frameT), frameD, op.x0 + frameT * 0.5f, baseY + op.y0 + opH * 0.5f, facadeZ, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            emitTransformedBox(frameT, maxf(0.05f, opH - frameT), frameD, op.x1 - frameT * 0.5f, baseY + op.y0 + opH * 0.5f, facadeZ, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            emitTransformedBox(opW + 0.12f, frameT + 0.02f, frameD + sillProj, op.x0 + opW * 0.5f, baseY + op.y0 + (frameT + 0.02f) * 0.5f, facadeZ + sillProj * 0.5f, 0, 0, 0, 3.0f, 0, 0, 0, 0);
        } else {
            const float doorD = thickness + 0.08f;
            emitTransformedBox(opW + frameT * 2.0f, frameT, doorD, op.x0 + opW * 0.5f, baseY + op.y1 - frameT * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            emitTransformedBox(frameT, opH, doorD, op.x0 + frameT * 0.5f, baseY + op.y0 + opH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            emitTransformedBox(frameT, opH, doorD, op.x1 - frameT * 0.5f, baseY + op.y0 + opH * 0.5f, 0.0f, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            // Open walk-through portal leaves swung 90 degrees so doorway center remains 100% passable
            const float leafW = maxf(0.08f, (opW - frameT * 2.0f) * 0.45f);
            const float leafH = maxf(0.1f, opH - frameT);
            const float leafT = 0.05f;
            emitTransformedBox(leafT, leafH, leafW, op.x0 + frameT + leafT * 0.5f, baseY + op.y0 + leafH * 0.5f, leafW * 0.5f, 0, 0, 0, 3.0f, 0, 0, 0, 0);
            emitTransformedBox(leafT, leafH, leafW, op.x1 - frameT - leafT * 0.5f, baseY + op.y0 + leafH * 0.5f, leafW * 0.5f, 0, 0, 0, 3.0f, 0, 0, 0, 0);
        }
    }
    rangeCount[1] = outIndexCount - rangeStart[1];

    // Range 2: Window Glass Panes (isolated for translucent glass shader assignment)
    rangeStart[2] = outIndexCount;
    for (int32_t i = 0; i < safeCount; ++i) {
        const ResolvedOp& op = ops[i];
        if (!op.isWindow) continue;
        const float opW = maxf(0.1f, op.x1 - op.x0 - frameT * 2.0f);
        const float opH = maxf(0.1f, op.y1 - op.y0 - frameT * 2.0f);
        emitTransformedBox(opW, opH, 0.02f, op.x0 + (op.x1 - op.x0) * 0.5f, baseY + op.y0 + (op.y1 - op.y0) * 0.5f, facadeZ, 0, 0, 0, 1.0f, 0, 0, 0, 0);
    }
    rangeCount[2] = outIndexCount - rangeStart[2];
    return outIndexCount;
}

void BuildingGeometryKernel::appendFrustumGeom(
    float bw, float bl, float tw, float tl,
    float y0, float h, int32_t includeUnderside, float aoDarkening
) noexcept {
    const float bx = bw * 0.5f, bz = bl * 0.5f;
    const float tx = tw * 0.5f, tz = tl * 0.5f;
    const float y1 = y0 + h;
    const float slopeZ = hypot2f(bz - tz, h) / 1.5f;
    const float slopeX = hypot2f(bx - tx, h) / 1.5f;
    const float ubw = bw / 1.5f, utw = tw / 1.5f;
    const float ubl = bl / 1.5f, utl = tl / 1.5f;
    const float fadeH = 0.35f;

    // Exterior 4 slopes
    pushQuad(-bx, y0, bz, 0, 0,  bx, y0, bz, ubw, 0,  tx, y1, tz, (ubw + utw) * 0.5f, slopeZ,  -tx, y1, tz, (ubw - utw) * 0.5f, slopeZ, y0, fadeH, aoDarkening);
    pushQuad( bx, y0, -bz, 0, 0, -bx, y0, -bz, ubw, 0, -tx, y1, -tz, (ubw + utw) * 0.5f, slopeZ,   tx, y1, -tz, (ubw - utw) * 0.5f, slopeZ, y0, fadeH, aoDarkening);
    pushQuad( bx, y0, bz, 0, 0,  bx, y0, -bz, ubl, 0,  tx, y1, -tz, (ubl + utl) * 0.5f, slopeX,   tx, y1, tz, (ubl - utl) * 0.5f, slopeX, y0, fadeH, aoDarkening);
    pushQuad(-bx, y0, -bz, 0, 0, -bx, y0, bz, ubl, 0, -tx, y1, tz, (ubl + utl) * 0.5f, slopeX,  -tx, y1, -tz, (ubl - utl) * 0.5f, slopeX, y0, fadeH, aoDarkening);
    // Ridge closure plate
    pushQuad(-tx, y1, tz, 0, 0,  tx, y1, tz, utw, 0,  tx, y1, -tz, utw, utl,  -tx, y1, -tz, 0, utl, y0, fadeH, aoDarkening);

    if (includeUnderside) {
        pushQuad( bx, y0, bz, ubw, 0, -bx, y0, bz, 0, 0, -tx, y1, tz, (ubw - utw) * 0.5f, slopeZ,  tx, y1, tz, (ubw + utw) * 0.5f, slopeZ, y0, fadeH, aoDarkening);
        pushQuad(-bx, y0, -bz, ubw, 0,  bx, y0, -bz, 0, 0,  tx, y1, -tz, (ubw - utw) * 0.5f, slopeZ, -tx, y1, -tz, (ubw + utw) * 0.5f, slopeZ, y0, fadeH, aoDarkening);
        pushQuad( bx, y0, -bz, ubl, 0,  bx, y0, bz, 0, 0,  tx, y1, tz, (ubl - utl) * 0.5f, slopeX,  tx, y1, -tz, (ubl + utl) * 0.5f, slopeX, y0, fadeH, aoDarkening);
        pushQuad(-bx, y0, bz, ubl, 0, -bx, y0, -bz, 0, 0, -tx, y1, -tz, (ubl - utl) * 0.5f, slopeX, -tx, y1, tz, (ubl + utl) * 0.5f, slopeX, y0, fadeH, aoDarkening);
    }
}

int32_t BuildingGeometryKernel::buildRoofFrustumTier(
    float bw, float bl,
    float tw, float tl,
    float y0, float h,
    int32_t includeUnderside,
    float aoDarkening
) noexcept {
    reset();
    rangeStart[0] = 0;
    appendFrustumGeom(bw, bl, tw, tl, y0, h, includeUnderside, aoDarkening);
    rangeCount[0] = outIndexCount;
    return outIndexCount;
}

int32_t BuildingGeometryKernel::buildRoofTypology(
    int32_t roofTypeCode,
    float rw,
    float rl,
    float baseY,
    float roofH,
    int32_t teethCount,
    float aoDarkening
) noexcept {
    reset();
    rangeStart[0] = 0;
    const float safeDark = clampf(aoDarkening, 0.0f, 0.28f);

    if (roofTypeCode == 0) {
        // Joglo 2-tier (Emper + Brunjung)
        const float minSpan = minf(rw, rl);
        const float t1H = maxf(1.05f, minf(1.6f, minSpan * 0.10f));
        const float t1TopW = maxf(2.4f, rw * 0.48f);
        const float t1TopL = maxf(2.4f, rl * 0.48f);
        appendFrustumGeom(rw, rl, t1TopW, t1TopL, baseY, t1H, 1, safeDark);

        const float t2BaseW = t1TopW + 0.45f;
        const float t2BaseL = t1TopL + 0.45f;
        const float t2H = maxf(2.6f, minf(4.2f, minSpan * 0.24f));
        const bool ridgeLong = rl >= rw;
        const float ridgeSpan = maxf(0.9f, absf(t2BaseL - t2BaseW) * 0.72f + minf(t2BaseW, t2BaseL) * 0.14f);
        const float t2TopW = ridgeLong ? 0.42f : ridgeSpan;
        const float t2TopL = ridgeLong ? ridgeSpan : 0.42f;
        appendFrustumGeom(t2BaseW, t2BaseL, t2TopW, t2TopL, baseY + t1H - 0.06f, t2H, 1, safeDark);
    } else if (roofTypeCode == 1) {
        // Limasan / Hip
        const float halfW = rw * 0.5f;
        const float halfL = rl * 0.5f;
        const float ridgeLen = maxf(0.5f, rl - rw * 0.75f);
        const float halfR = ridgeLen * 0.5f;
        const float slopeLenSide = hypot2f(halfW, roofH);
        const float slopeLenEnd = hypot2f(halfL - halfR, roofH);
        const float uScaleL = rl / 1.6f, vScaleS = slopeLenSide / 1.6f;
        const float uScaleW = rw / 1.6f, vScaleE = slopeLenEnd / 1.6f;
        const float y1 = baseY + roofH;

        pushQuad(-halfW, baseY, -halfL, 0, 0,  -halfW, baseY, halfL, uScaleL, 0,  0, y1, halfR, uScaleL, vScaleS,  0, y1, -halfR, 0, vScaleS, baseY, 0.35f, safeDark);
        pushQuad( halfW, baseY, -halfL, 0, vScaleS,  0, y1, -halfR, uScaleL, vScaleS,  0, y1, halfR, uScaleL, 0,  halfW, baseY, halfL, 0, 0, baseY, 0.35f, safeDark);

        // Front & Back triangular hip faces
        auto pushTriVerts = [&](float x0, float y0v, float z0, float u0, float v0,
                                float x1, float y1v, float z1, float u1, float v1,
                                float x2, float y2v, float z2, float u2, float v2) {
            const float ux = x1 - x0, uy = y1v - y0v, uz = z1 - z0;
            const float vx = x2 - x0, vy = y2v - y0v, vz = z2 - z0;
            float nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
            const float inv = 1.0f / maxf(1e-6f, sqrtf_fast(nx * nx + ny * ny + nz * nz));
            nx *= inv; ny *= inv; nz *= inv;
            const float ao0 = evalContactAO(y0v, baseY, 0.35f, safeDark);
            const float ao1 = evalContactAO(y1v, baseY, 0.35f, safeDark);
            const float ao2 = evalContactAO(y2v, baseY, 0.35f, safeDark);
            const int32_t a = pushVertex(x0, y0v, z0, nx, ny, nz, u0, v0, ao0, ao0, ao0);
            const int32_t b = pushVertex(x1, y1v, z1, nx, ny, nz, u1, v1, ao1, ao1, ao1);
            const int32_t c = pushVertex(x2, y2v, z2, nx, ny, nz, u2, v2, ao2, ao2, ao2);
            if (a >= 0 && b >= 0 && c >= 0) pushTri(static_cast<uint32_t>(a), static_cast<uint32_t>(b), static_cast<uint32_t>(c));
        };
        pushTriVerts(-halfW, baseY, halfL, 0, 0,  halfW, baseY, halfL, uScaleW, 0,  0, y1, halfR, uScaleW * 0.5f, vScaleE);
        pushTriVerts( halfW, baseY, -halfL, uScaleW, 0, -halfW, baseY, -halfL, 0, 0,  0, y1, -halfR, uScaleW * 0.5f, vScaleE);
    } else if (roofTypeCode == 2) {
        // Gable / Pelana
        const float halfW = rw * 0.5f, halfL = rl * 0.5f;
        const float slopeLen = hypot2f(halfW, roofH);
        const float uScaleL = rl / 1.6f, vScaleS = slopeLen / 1.6f;
        const float uScaleW = rw / 1.6f, vScaleH = roofH / 1.6f;
        const float y1 = baseY + roofH;
        pushQuad(-halfW, baseY, -halfL, 0, 0,  -halfW, baseY, halfL, uScaleL, 0,  0, y1, halfL, uScaleL, vScaleS,  0, y1, -halfL, 0, vScaleS, baseY, 0.35f, safeDark);
        pushQuad( 0, y1, -halfL, 0, vScaleS,  0, y1, halfL, uScaleL, vScaleS,  halfW, baseY, halfL, uScaleL, 0,  halfW, baseY, -halfL, 0, 0, baseY, 0.35f, safeDark);

        auto pushGable = [&](float zPos, bool flip) {
            const float x0 = flip ? halfW : -halfW;
            const float x1 = flip ? -halfW : halfW;
            const float aoB = evalContactAO(baseY, baseY, 0.35f, safeDark);
            const float nz = flip ? -1.0f : 1.0f;
            const int32_t a = pushVertex(x0, baseY, zPos, 0, 0, nz, 0, 0, aoB, aoB, aoB);
            const int32_t b = pushVertex(x1, baseY, zPos, 0, 0, nz, uScaleW, 0, aoB, aoB, aoB);
            const int32_t c = pushVertex(0, y1, zPos, 0, 0, nz, uScaleW * 0.5f, vScaleH, 1, 1, 1);
            if (a >= 0 && b >= 0 && c >= 0) pushTri(static_cast<uint32_t>(a), static_cast<uint32_t>(b), static_cast<uint32_t>(c));
        };
        pushGable(halfL, false);
        pushGable(-halfL, true);
    } else if (roofTypeCode == 3) {
        // Shed
        const float slopeLen = hypot2f(rl, roofH);
        const float angle = atan2f_det(roofH, rl);
        emitTransformedBox(rw, 0.15f, slopeLen, 0, baseY + roofH * 0.5f + 0.1f, 0, -angle, 0, 0, 1.6f, 0, baseY, 0.35f, 0);
    } else if (roofTypeCode == 4) {
        // Sawtooth
        const int32_t safeTeeth = maxi(1, mini(12, teethCount));
        const float toothLen = rl / static_cast<float>(safeTeeth);
        const float slopeLen = hypot2f(toothLen, roofH);
        const float angle = atan2f_det(roofH, toothLen);
        rangeStart[0] = outIndexCount;
        for (int32_t t = 0; t < safeTeeth; ++t) {
            const float tz = -rl * 0.5f + (static_cast<float>(t) + 0.5f) * toothLen;
            emitTransformedBox(rw, 0.12f, slopeLen, 0, baseY + roofH * 0.5f, tz, -angle, 0, 0, 1.6f, 0, baseY, 0.35f, 0);
        }
        rangeCount[0] = outIndexCount - rangeStart[0];
        rangeStart[2] = outIndexCount;
        for (int32_t t = 0; t < safeTeeth; ++t) {
            const float tz = -rl * 0.5f + (static_cast<float>(t) + 0.5f) * toothLen;
            emitTransformedBox(rw * 0.95f, roofH, 0.05f, 0, baseY + roofH * 0.5f, tz + toothLen * 0.5f, 0, 0, 0, 1.0f, 0, baseY, 0.35f, 0);
        }
        rangeCount[2] = outIndexCount - rangeStart[2];
        return outIndexCount;
    } else if (roofTypeCode == 5) {
        // Arched Vault (8 segments)
        const int32_t segs = 8;
        const float radius = rw * 0.55f;
        const float totalAngle = PI * 0.7f;
        const float angleStep = totalAngle / static_cast<float>(segs);
        const float startAngle = -totalAngle * 0.5f;
        const float segW = (rw * 1.1f) / static_cast<float>(segs);
        for (int32_t i = 0; i < segs; ++i) {
            const float a = startAngle + (static_cast<float>(i) + 0.5f) * angleStep;
            const float px = sinf_det(a) * radius;
            const float py = baseY + cosf_det(a) * roofH;
            emitTransformedBox(segW, 0.14f, rl, px, py, 0, 0, 0, -a, 1.6f, 0, baseY, 0.35f, 0);
        }
    } else if (roofTypeCode == 6) {
        // Butterfly
        const float halfW = rw * 0.5f;
        const float slopeLen = hypot2f(halfW, roofH);
        const float angle = atan2f_det(roofH, halfW);
        emitTransformedBox(slopeLen, 0.14f, rl, -halfW * 0.5f, baseY + roofH * 0.5f, 0, 0, 0, angle, 1.6f, 0, baseY, 0.35f, 0);
        emitTransformedBox(slopeLen, 0.14f, rl,  halfW * 0.5f, baseY + roofH * 0.5f, 0, 0, 0, -angle, 1.6f, 0, baseY, 0.35f, 0);
    } else if (roofTypeCode == 7) {
        // OverhangContactAOSkirt (exact 4-edge underside bevel matching RoofMeshBuilder.addOverhangContactAO)
        const float safeAO = clampf(aoDarkening, 0.15f, 0.22f);
        const float hwOuter = maxf(0.8f, rw * 0.5f - 0.06f);
        const float hlOuter = maxf(0.8f, rl * 0.5f - 0.06f);
        const float bandInset = minf(0.45f, minf(hwOuter, hlOuter) * 0.22f);
        const float hwInner = maxf(0.2f, hwOuter - bandInset);
        const float hlInner = maxf(0.2f, hlOuter - bandInset);
        const float yOuter = baseY - 0.055f;
        const float yInner = baseY - 0.145f;
        pushQuad(-hwOuter, yOuter, hlOuter, 0, 0,  hwOuter, yOuter, hlOuter, 1, 0,  hwInner, yInner, hlInner, 1, 1,  -hwInner, yInner, hlInner, 0, 1, yInner, 0.35f, safeAO);
        pushQuad( hwOuter, yOuter, -hlOuter, 0, 0, -hwOuter, yOuter, -hlOuter, 1, 0, -hwInner, yInner, -hlInner, 1, 1,  hwInner, yInner, -hlInner, 0, 1, yInner, 0.35f, safeAO);
        pushQuad( hwOuter, yOuter, hlOuter, 0, 0,   hwOuter, yOuter, -hlOuter, 1, 0,  hwInner, yInner, -hlInner, 1, 1,  hwInner, yInner, hlInner, 0, 1, yInner, 0.35f, safeAO);
        pushQuad(-hwOuter, yOuter, -hlOuter, 0, 0, -hwOuter, yOuter, hlOuter, 1, 0,  -hwInner, yInner, hlInner, 1, 1, -hwInner, yInner, -hlInner, 0, 1, yInner, 0.35f, safeAO);
    } else if (roofTypeCode == 8) {
        // SimplifiedRoofCap (teethCount != 0 -> gable, else hip/limasan)
        const float hw = rw * 0.5f + 0.15f;
        const float hl = rl * 0.5f + 0.15f;
        const float ridgeH = maxf(0.8f, roofH);
        if (teethCount != 0) {
            pushVertex(0, ridgeH, -hl, 0, 1, 0, 0, 0, 1, 1, 1);
            pushVertex(0, ridgeH, hl,  0, 1, 0, 0, 1, 1, 1, 1);
            pushVertex(-hw, 0, -hl, -0.7f, 0.7f, 0, 0, 0, 1, 1, 1);
            pushVertex(-hw, 0, hl,  -0.7f, 0.7f, 0, 0, 1, 1, 1, 1);
            pushVertex(hw, 0, -hl,  0.7f, 0.7f, 0, 1, 0, 1, 1, 1);
            pushVertex(hw, 0, hl,   0.7f, 0.7f, 0, 1, 1, 1, 1, 1);
            const uint32_t idxArr[18] = {2, 0, 3, 3, 0, 1, 0, 4, 1, 4, 5, 1, 1, 5, 3, 0, 2, 4};
            for (int i = 0; i < 6; ++i) pushTri(idxArr[i * 3], idxArr[i * 3 + 1], idxArr[i * 3 + 2]);
        } else {
            const float ridgeW = maxf(0.4f, rw * 0.3f);
            pushVertex(-ridgeW * 0.5f, ridgeH, 0, 0, 1, 0, 0.35f, 0.5f, 1, 1, 1);
            pushVertex(ridgeW * 0.5f, ridgeH, 0,  0, 1, 0, 0.65f, 0.5f, 1, 1, 1);
            pushVertex(-hw, 0, -hl, -0.5f, 0.7f, -0.5f, 0, 0, 1, 1, 1);
            pushVertex(hw, 0, -hl,   0.5f, 0.7f, -0.5f, 1, 0, 1, 1, 1);
            pushVertex(hw, 0, hl,    0.5f, 0.7f,  0.5f, 1, 1, 1, 1, 1);
            pushVertex(-hw, 0, hl,  -0.5f, 0.7f,  0.5f, 0, 1, 1, 1, 1);
            const uint32_t idxArr[18] = {5, 4, 0, 4, 1, 0, 2, 0, 3, 3, 0, 1, 2, 5, 0, 4, 3, 1};
            for (int i = 0; i < 6; ++i) pushTri(idxArr[i * 3], idxArr[i * 3 + 1], idxArr[i * 3 + 2]);
        }
    }

    rangeCount[0] = outIndexCount - rangeStart[0];
    return outIndexCount;
}

} // namespace arscity::buildings
