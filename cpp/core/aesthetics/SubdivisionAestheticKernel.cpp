#include "core/aesthetics/SubdivisionAestheticKernel.hpp"

namespace arscity::aesthetics {

using namespace arscity::math;

void SubdivisionAestheticKernel::pushLocalParcel(
    float originX,
    float originZ,
    float cosR,
    float sinR,
    float blockRotY,
    float lx,
    float lz,
    float w,
    float d,
    float localRot,
    float gsbM,
    int32_t floors,
    int32_t zoneCode
) noexcept {
    if (parcelCount >= MAX_SUBDIV_PARCELS) return;
    const int32_t idx = parcelCount++;
    parcelCx[idx] = originX + (lx * cosR - lz * sinR);
    parcelCz[idx] = originZ + (lx * sinR + lz * cosR);
    parcelWidth[idx] = maxf(2.0f, w);
    parcelDepth[idx] = maxf(2.0f, d);
    parcelRotY[idx] = blockRotY + localRot;
    parcelGsbM[idx] = maxf(0.0f, gsbM);
    parcelAreaM2[idx] = parcelWidth[idx] * parcelDepth[idx];
    parcelFloors[idx] = floors;
    parcelZoneCode[idx] = zoneCode;
}

int32_t SubdivisionAestheticKernel::nextRhythmFloors(
    int32_t index,
    int32_t prevFloors,
    int32_t sameRunLen,
    int32_t minF,
    int32_t maxF,
    uint32_t seed
) noexcept {
    if (maxF <= minF) return minF;
    const float h = seededHash(static_cast<float>(index + 1) * 1.73f + static_cast<float>(seed & 0xFFFFu) * 0.013f);
    int32_t step = (h < 0.34f) ? -1 : (h > 0.66f ? 1 : 0);
    // Break monotonous runs >= 3 when height headroom exists
    if (step == 0 && sameRunLen >= 3) {
        if (prevFloors < maxF) step = 1;
        else if (prevFloors > minF) step = -1;
    }
    int32_t f = prevFloors + step;
    if (f < minF) f = minF;
    if (f > maxF) f = maxF;
    return f;
}

int32_t SubdivisionAestheticKernel::generateDistrictParcels(
    float originX,
    float originZ,
    float blockWidthM,
    float blockDepthM,
    float rotationY,
    int32_t topologyType,
    float lotWidthM,
    float lotDepthM,
    float roadWidthM,
    float baseGsbM,
    int32_t baseFloors,
    int32_t maxFloors,
    int32_t zoneCode,
    uint32_t seed
) noexcept {
    parcelCount = 0;

    const float blkW = maxf(16.0f, blockWidthM);
    const float blkD = maxf(16.0f, blockDepthM);
    const float lw = maxf(6.0f, lotWidthM);
    const float ld = maxf(8.0f, lotDepthM);
    const float rdW = maxf(4.0f, roadWidthM);
    const int32_t minF = maxi(1, baseFloors);
    const int32_t maxF = maxi(minF, maxFloors);

    const float cosR = cosf_det(rotationY);
    const float sinR = sinf_det(rotationY);

    int32_t prevFloors = minF;
    int32_t sameRun = 0;
    auto pickFloors = [&](int32_t idx) noexcept -> int32_t {
        const int32_t f = nextRhythmFloors(idx, prevFloors, sameRun, minF, maxF, seed);
        if (f == prevFloors) ++sameRun;
        else sameRun = 1;
        prevFloors = f;
        return f;
    };

    auto pickUniformGsb = [&](int32_t idx) noexcept -> float {
        const float j = seededHash(static_cast<float>(idx * 7 + 3) + static_cast<float>(seed & 0x3FFu) * 0.07f);
        // Keep GSB deviation strictly <= 0.35m from baseGsbM so Setback Consistency = 100
        return clampf(baseGsbM + (j - 0.5f) * 0.65f, 0.0f, ld * 0.4f);
    };

    if (topologyType == TOPO_CURVY) {
        // Organic S-curve spine running along local Z with perpendicular street-facing parcels on both sides
        const float amp = minf(blkW * 0.10f, 8.0f);
        const int32_t colLots = maxi(2, mini(64, static_cast<int32_t>(floorf_fast((blkD - 4.0f) / lw))));
        const float stepZ = (blkD - 4.0f) / static_cast<float>(colLots);
        const float startZ = -0.5f * (blkD - 4.0f) + 0.5f * stepZ;
        const float halfCorridor = rdW * 0.5f + 1.5f;
        const float effDepth = clampf((blkW * 0.5f) - halfCorridor - amp - 0.5f, 7.0f, ld);

        for (int32_t i = 0; i < colLots && parcelCount < MAX_SUBDIV_PARCELS; ++i) {
            const float z = startZ + static_cast<float>(i) * stepZ;
            const float u = (static_cast<float>(i) + 0.5f) / static_cast<float>(colLots);
            const float curveX = sinf_det(u * TWO_PI) * amp;
            const float dxdz = (TWO_PI / maxf(1.0f, blkD - 4.0f)) * amp * cosf_det(u * TWO_PI);
            const float tangentRot = atan2f_det(dxdz, 1.0f);
            const float normLen = sqrtf_fast(1.0f + dxdz * dxdz);
            const float nx = 1.0f / normLen;
            const float nz = -dxdz / normLen;
            const float offsetDist = halfCorridor + effDepth * 0.5f;

            // Left & right side parcels along the curvy spine
            const int32_t fL = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                curveX - nx * offsetDist, z - nz * offsetDist,
                stepZ * 0.94f, effDepth, tangentRot + HALF_PI,
                pickUniformGsb(parcelCount), fL, zoneCode
            );
            const int32_t fR = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                curveX + nx * offsetDist, z + nz * offsetDist,
                stepZ * 0.94f, effDepth, tangentRot - HALF_PI,
                pickUniformGsb(parcelCount), fR, zoneCode
            );
        }
        return parcelCount;
    }

    if (topologyType == TOPO_CUL_DE_SAC) {
        // Single cul-de-sac stem running from -Z edge toward +Z center ending in a 7.5m turnaround bulb
        constexpr float BULB_CLEAR_RADIUS = 7.5f;
        const float bulbCenterZ = 0.25f * blkD;
        const float stemHalfClear = rdW * 0.5f + 1.4f;
        const float sideDepth = clampf((blkW * 0.5f) - stemHalfClear - 1.0f, 7.0f, ld);

        const float stemStartZ = -0.5f * blkD + 2.0f;
        const float stemEndZ = bulbCenterZ - BULB_CLEAR_RADIUS - 1.0f;
        const float stemSpan = stemEndZ - stemStartZ;
        if (stemSpan >= lw) {
            const int32_t stemRows = maxi(1, static_cast<int32_t>(floorf_fast(stemSpan / lw)));
            const float rowStep = stemSpan / static_cast<float>(stemRows);
            for (int32_t i = 0; i < stemRows && parcelCount < MAX_SUBDIV_PARCELS; ++i) {
                const float z = stemStartZ + (static_cast<float>(i) + 0.5f) * rowStep;
                const float ox = stemHalfClear + sideDepth * 0.5f;
                const int32_t fL = pickFloors(parcelCount);
                pushLocalParcel(
                    originX, originZ, cosR, sinR, rotationY,
                    -ox, z, rowStep * 0.94f, sideDepth, HALF_PI,
                    pickUniformGsb(parcelCount), fL, zoneCode
                );
                const int32_t fR = pickFloors(parcelCount);
                pushLocalParcel(
                    originX, originZ, cosR, sinR, rotationY,
                    ox, z, rowStep * 0.94f, sideDepth, -HALF_PI,
                    pickUniformGsb(parcelCount), fR, zoneCode
                );
            }
        }

        // Radial cul-de-sac lots around the single 7.5m turnaround bulb arc (leaving bulb clean & unoverlapped)
        const float radialDepth = clampf(minf(blkW * 0.5f, blkD * 0.5f - bulbCenterZ) - BULB_CLEAR_RADIUS - 0.5f, 7.0f, ld);
        const float ringRadius = BULB_CLEAR_RADIUS + radialDepth * 0.5f + 0.6f;
        constexpr int32_t RADIAL_LOTS = 7;
        constexpr float ARC_SPAN = PI * 1.15f; // ~207 degrees around the far bulb perimeter
        const float startAng = -HALF_PI - (ARC_SPAN - PI) * 0.5f; // sweeps from left-stem across +Z cap to right-stem

        for (int32_t i = 0; i < RADIAL_LOTS && parcelCount < MAX_SUBDIV_PARCELS; ++i) {
            const float frac = static_cast<float>(i) / static_cast<float>(RADIAL_LOTS - 1);
            const float theta = -0.10f + frac * (PI + 0.20f); // 0=+X side, PI/2=+Z cap, PI=-X side
            const float lx = cosf_det(theta) * ringRadius;
            const float lz = bulbCenterZ + sinf_det(theta) * ringRadius;
            (void)startAng;
            const float rotLocal = atan2f_det(-lx, -(lz - bulbCenterZ));
            const int32_t f = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                lx, lz, lw * 0.92f, radialDepth, rotLocal,
                pickUniformGsb(parcelCount), f, zoneCode
            );
        }
        return parcelCount;
    }

    if (topologyType == TOPO_SUPERBLOCK) {
        // Superblock: perimeter lot ring + dedicated green open courtyard at center
        const float courtW = blkW * 0.42f;
        const float courtD = blkD * 0.42f;
        const float ringDepthX = clampf((blkW - courtW) * 0.5f - 2.0f, 7.0f, ld);
        const float ringDepthZ = clampf((blkD - courtD) * 0.5f - 2.0f, 7.0f, ld);

        // North & South rows (facing outward +/- Z)
        const int32_t nx = maxi(2, mini(32, static_cast<int32_t>(floorf_fast((blkW - 4.0f) / lw))));
        const float stepX = (blkW - 4.0f) / static_cast<float>(nx);
        for (int32_t i = 0; i < nx && parcelCount < MAX_SUBDIV_PARCELS; ++i) {
            const float lx = -0.5f * (blkW - 4.0f) + (static_cast<float>(i) + 0.5f) * stepX;
            const float oz = 0.5f * (blkD - ringDepthZ) - 1.0f;
            const int32_t fN = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                lx, -oz, stepX * 0.94f, ringDepthZ, 0.0f,
                pickUniformGsb(parcelCount), fN, zoneCode
            );
            const int32_t fS = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                lx, oz, stepX * 0.94f, ringDepthZ, PI,
                pickUniformGsb(parcelCount), fS, zoneCode
            );
        }

        // East & West flank rows (between N & S rows)
        const float innerD = maxf(lw, courtD);
        const int32_t nz = maxi(1, mini(24, static_cast<int32_t>(floorf_fast(innerD / lw))));
        const float stepZ = innerD / static_cast<float>(nz);
        for (int32_t j = 0; j < nz && parcelCount < MAX_SUBDIV_PARCELS; ++j) {
            const float lz = -0.5f * innerD + (static_cast<float>(j) + 0.5f) * stepZ;
            const float ox = 0.5f * (blkW - ringDepthX) - 1.0f;
            const int32_t fW = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                -ox, lz, stepZ * 0.94f, ringDepthX, HALF_PI,
                pickUniformGsb(parcelCount), fW, zoneCode
            );
            const int32_t fE = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                ox, lz, stepZ * 0.94f, ringDepthX, -HALF_PI,
                pickUniformGsb(parcelCount), fE, zoneCode
            );
        }

        // Dedicated central green courtyard parcel (zoneCode = 3, floors = 0, GSB = 0)
        pushLocalParcel(
            originX, originZ, cosR, sinR, rotationY,
            0.0f, 0.0f, maxf(6.0f, courtW - 2.0f), maxf(6.0f, courtD - 2.0f), 0.0f,
            0.0f, 0, 3
        );
        return parcelCount;
    }

    // Default TOPO_GRID (0): double-loaded urban blocks separated by internal roads
    const float rowPitch = ld * 2.0f + rdW + 2.0f;
    const int32_t blockStrips = maxi(1, mini(12, static_cast<int32_t>(floorf_fast((blkD + rdW) / rowPitch))));
    const int32_t cols = maxi(1, mini(40, static_cast<int32_t>(floorf_fast((blkW - 2.0f) / lw))));
    const float colStep = (blkW - 2.0f) / static_cast<float>(cols);
    const float effStripD = clampf(((blkD + rdW) / static_cast<float>(blockStrips) - rdW - 2.0f) * 0.5f, 7.0f, ld);

    const float totalGridD = static_cast<float>(blockStrips) * (effStripD * 2.0f + rdW) - rdW;
    const float startGridZ = -0.5f * totalGridD;

    for (int32_t s = 0; s < blockStrips; ++s) {
        const float stripBaseZ = startGridZ + static_cast<float>(s) * (effStripD * 2.0f + rdW);
        const float zTop = stripBaseZ + effStripD * 0.5f;
        const float zBot = stripBaseZ + effStripD * 1.5f + 0.5f;

        for (int32_t c = 0; c < cols && parcelCount < MAX_SUBDIV_PARCELS; ++c) {
            const float lx = -0.5f * (blkW - 2.0f) + (static_cast<float>(c) + 0.5f) * colStep;
            const int32_t fTop = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                lx, zTop, colStep * 0.94f, effStripD, PI,
                pickUniformGsb(parcelCount), fTop, zoneCode
            );
            const int32_t fBot = pickFloors(parcelCount);
            pushLocalParcel(
                originX, originZ, cosR, sinR, rotationY,
                lx, zBot, colStep * 0.94f, effStripD, 0.0f,
                pickUniformGsb(parcelCount), fBot, zoneCode
            );
        }
    }

    return parcelCount;
}

void SubdivisionAestheticKernel::resetCorridors() noexcept {
    corridorCount = 0;
    rowFloorsPoolLen = 0;
    setbacksPoolLen = 0;
}

int32_t SubdivisionAestheticKernel::addCorridor(
    float avgHeightM,
    float streetWidthM,
    int32_t hasTrees,
    int32_t zoneType,
    float buildingFrontageM,
    float lotFrontageM,
    int32_t identicalCount,
    int32_t areIdentical
) noexcept {
    if (corridorCount >= MAX_CORRIDORS) return -1;
    const int32_t idx = corridorCount++;
    corAvgHeightM[idx] = avgHeightM;
    corStreetWidthM[idx] = streetWidthM;
    corHasTrees[idx] = hasTrees ? 1 : 0;
    corZoneType[idx] = zoneType;
    corBuildingFrontageM[idx] = buildingFrontageM;
    corLotFrontageM[idx] = lotFrontageM;
    corIdenticalCount[idx] = identicalCount;
    corAreIdentical[idx] = areIdentical ? 1 : 0;
    corFloorsOffset[idx] = rowFloorsPoolLen;
    corFloorsLen[idx] = 0;
    corSetbacksOffset[idx] = setbacksPoolLen;
    corSetbacksLen[idx] = 0;
    return idx;
}

int32_t SubdivisionAestheticKernel::appendCorridorRowFloor(int32_t corridorIdx, int32_t floors) noexcept {
    if (corridorIdx < 0 || corridorIdx >= corridorCount || rowFloorsPoolLen >= MAX_ROW_FLOORS_POOL) return -1;
    if (corFloorsLen[corridorIdx] == 0) {
        corFloorsOffset[corridorIdx] = rowFloorsPoolLen;
    }
    rowFloorsPool[rowFloorsPoolLen++] = floors;
    corFloorsLen[corridorIdx]++;
    return corFloorsLen[corridorIdx];
}

int32_t SubdivisionAestheticKernel::appendCorridorSetback(int32_t corridorIdx, float setbackM) noexcept {
    if (corridorIdx < 0 || corridorIdx >= corridorCount || setbacksPoolLen >= MAX_SETBACKS_POOL) return -1;
    if (corSetbacksLen[corridorIdx] == 0) {
        corSetbacksOffset[corridorIdx] = setbacksPoolLen;
    }
    setbacksPool[setbacksPoolLen++] = setbackM;
    corSetbacksLen[corridorIdx]++;
    return corSetbacksLen[corridorIdx];
}

int32_t SubdivisionAestheticKernel::evaluateCorridorsBatch() noexcept {
    for (int32_t i = 0; i < corridorCount; ++i) {
        const float streetW = maxf(2.0f, corStreetWidthM[i]);
        const float bldH = maxf(2.0f, corAvgHeightM[i]);
        const float hwRatio = bldH / streetW;
        outHwRatio[i] = roundf_det(hwRatio * 100.0f) * 0.01f;

        int32_t warnMask = 0;
        int32_t status = CORRIDOR_BAIK;
        int32_t hwScore = 95;

        if (hwRatio >= 1.40f) {
            status = CORRIDOR_TERLALU_SEMPIT;
            hwScore = 40;
            warnMask |= 1;
        } else if (hwRatio <= 0.25f) {
            if (corHasTrees[i] == 0) {
                status = CORRIDOR_TERLALU_TERBUKA;
                hwScore = 45;
                warnMask |= 2;
            } else {
                status = CORRIDOR_BAIK;
                hwScore = 95;
            }
        }
        outStatusCode[i] = status;

        float wallCont = 80.0f;
        if (corBuildingFrontageM[i] >= 0.0f && corLotFrontageM[i] > 0.0f) {
            wallCont = minf(100.0f, (corBuildingFrontageM[i] / corLotFrontageM[i]) * 100.0f);
        }
        if (corZoneType[i] == 1 && wallCont < 75.0f) {
            warnMask |= 4;
        }
        outWallContinuity[i] = roundf_det(wallCont * 10.0f) * 0.1f;

        // Height variation score
        const int32_t effIdentical = corIdenticalCount[i] > 0
            ? corIdenticalCount[i]
            : (corAreIdentical[i] != 0 ? 10 : 0);
        const int32_t flOff = corFloorsOffset[i];
        const int32_t flLen = corFloorsLen[i];

        int32_t heightScore = 85;
        if (effIdentical >= 10 || (corAreIdentical[i] != 0 && effIdentical >= 5)) {
            heightScore = 35;
            warnMask |= 8;
        } else if (flLen <= 1) {
            heightScore = 85;
        } else {
            const int32_t firstF = rowFloorsPool[flOff];
            bool allSame = true;
            int32_t maxAdjDelta = 0;
            int32_t largeJumpCount = 0;
            for (int32_t k = 1; k < flLen; ++k) {
                const int32_t cur = rowFloorsPool[flOff + k];
                const int32_t prev = rowFloorsPool[flOff + k - 1];
                if (cur != firstF) allSame = false;
                const int32_t delta = cur > prev ? (cur - prev) : (prev - cur);
                if (delta > maxAdjDelta) maxAdjDelta = delta;
                if (delta > 2) ++largeJumpCount;
            }

            if (allSame && flLen >= 10) {
                heightScore = 35;
                warnMask |= 8;
            } else if (maxAdjDelta <= 1) {
                heightScore = 95;
            } else if (maxAdjDelta == 2 && largeJumpCount <= 1) {
                heightScore = 80;
            } else {
                heightScore = 60;
                warnMask |= 8;
            }
        }
        outHeightVarScore[i] = heightScore;

        // Setback consistency score
        const int32_t sbOff = corSetbacksOffset[i];
        const int32_t sbLen = corSetbacksLen[i];
        int32_t setbackScore = 90;
        if (sbLen > 1) {
            float sum = 0.0f;
            for (int32_t k = 0; k < sbLen; ++k) {
                sum += setbacksPool[sbOff + k];
            }
            const float mean = sum / static_cast<float>(sbLen);
            float maxDev = 0.0f;
            for (int32_t k = 0; k < sbLen; ++k) {
                const float dev = absf(setbacksPool[sbOff + k] - mean);
                if (dev > maxDev) maxDev = dev;
            }
            if (maxDev <= 0.5f) setbackScore = 100;
            else if (maxDev <= 1.5f) setbackScore = 80;
            else if (maxDev <= 3.0f) setbackScore = 60;
            else setbackScore = 40;
        }
        outSetbackScore[i] = setbackScore;

        const float totalF =
            static_cast<float>(hwScore) * 0.35f +
            wallCont * 0.25f +
            static_cast<float>(heightScore) * 0.25f +
            static_cast<float>(setbackScore) * 0.15f;
        int32_t overall = static_cast<int32_t>(roundf_det(totalF));
        if (overall < 0) overall = 0;
        if (overall > 100) overall = 100;
        outOverallScore[i] = overall;
        outWarningMask[i] = warnMask;
    }
    return corridorCount;
}

} // namespace arscity::aesthetics
