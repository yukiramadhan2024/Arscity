#include "core/spatial/RoadCurvatureSplineKernel.hpp"

namespace arscity::spatial {

using namespace arscity::math;

void RoadCurvatureSplineKernel::reset() noexcept {
    ctrlCount = 0;
    outSampleCount = 0;
    outTotalLength = 0.0f;
    outMinTurnRadius = 1e6f;
    outMaxSlopePct = 0.0f;
    outFilletCx = outFilletCz = 0.0f;
    outFilletAx = outFilletAz = 0.0f;
    outFilletBx = outFilletBz = 0.0f;
    outFilletSweepRad = 0.0f;
}

namespace {

inline float catmullRom1D(float p0, float p1, float p2, float p3, float t) noexcept {
    const float t2 = t * t;
    const float t3 = t2 * t;
    return 0.5f * ((2.0f * p1) +
                   (-p0 + p2) * t +
                   (2.0f * p0 - 5.0f * p1 + 4.0f * p2 - p3) * t2 +
                   (-p0 + 3.0f * p1 - 3.0f * p2 + p3) * t3);
}

} // namespace

int32_t RoadCurvatureSplineKernel::sampleRoadSpline(
    int32_t sampleCount,
    float bridgeDeckLiftY,
    const arscity::terrain::TerrainKernel* terrain
) noexcept {
    const int32_t nc = maxi(0, mini(MAX_SPLINE_CTRL, ctrlCount));
    const int32_t ns = maxi(2, mini(MAX_SPLINE_SAMPLES, sampleCount));
    outSampleCount = 0;
    outTotalLength = 0.0f;
    outMinTurnRadius = 1e6f;
    outMaxSlopePct = 0.0f;
    if (nc < 2) return 0;

    // 1. Over-sample dense raw Catmull-Rom curve for uniform arc-length parameterization
    constexpr int32_t RAW_N = 512;
    float rawX[RAW_N];
    float rawZ[RAW_N];
    float rawCumDist[RAW_N];
    rawCumDist[0] = 0.0f;

    const float maxSpan = static_cast<float>(nc - 1);
    for (int32_t i = 0; i < RAW_N; ++i) {
        const float u = (static_cast<float>(i) / static_cast<float>(RAW_N - 1)) * maxSpan;
        const int32_t seg = mini(nc - 2, static_cast<int32_t>(floorf_fast(u)));
        const float lt = u - static_cast<float>(seg);

        const int32_t i0 = maxi(0, seg - 1);
        const int32_t i1 = seg;
        const int32_t i2 = mini(nc - 1, seg + 1);
        const int32_t i3 = mini(nc - 1, seg + 2);

        rawX[i] = catmullRom1D(ctrlX[i0], ctrlX[i1], ctrlX[i2], ctrlX[i3], lt);
        rawZ[i] = catmullRom1D(ctrlZ[i0], ctrlZ[i1], ctrlZ[i2], ctrlZ[i3], lt);
        if (i > 0) {
            rawCumDist[i] = rawCumDist[i - 1] + hypot2f(rawX[i] - rawX[i - 1], rawZ[i] - rawZ[i - 1]);
        }
    }

    const float totalLen = rawCumDist[RAW_N - 1];
    outTotalLength = totalLen;
    if (totalLen < 1e-4f) return 0;

    // 2. Resample uniformly by arc-length and evaluate ground height from TerrainKernel
    int32_t rawCursor = 0;
    for (int32_t s = 0; s < ns; ++s) {
        const float targetArc = (static_cast<float>(s) / static_cast<float>(ns - 1)) * totalLen;
        while (rawCursor + 1 < RAW_N - 1 && rawCumDist[rawCursor + 1] < targetArc) {
            ++rawCursor;
        }
        const float d0 = rawCumDist[rawCursor];
        const float d1 = rawCumDist[rawCursor + 1];
        const float frac = (d1 > d0 + 1e-6f) ? clampf((targetArc - d0) / (d1 - d0), 0.0f, 1.0f) : 0.0f;

        const float wx = lerpf(rawX[rawCursor], rawX[rawCursor + 1], frac);
        const float wz = lerpf(rawZ[rawCursor], rawZ[rawCursor + 1], frac);
        const float groundY = (terrain && terrain->hasHeightfield) ? terrain->getHeightAt(wx, wz) : 0.0f;

        outX[s] = wx;
        outZ[s] = wz;
        outY[s] = groundY + bridgeDeckLiftY;
        outArcDist[s] = targetArc;
    }

    // 3. Two-pass parabolic vertical crest/sag smoothing (keeps endpoint elevations anchored)
    float smoothY[MAX_SPLINE_SAMPLES];
    for (int32_t pass = 0; pass < 2; ++pass) {
        smoothY[0] = outY[0];
        smoothY[ns - 1] = outY[ns - 1];
        for (int32_t s = 1; s < ns - 1; ++s) {
            smoothY[s] = 0.25f * outY[s - 1] + 0.50f * outY[s] + 0.25f * outY[s + 1];
        }
        for (int32_t s = 0; s < ns; ++s) outY[s] = smoothY[s];
    }

    // 4. Compute exact tangent/normal frames, signed horizontal curvature & superelevation bank
    float minR = 1e6f;
    float maxSlopePct = 0.0f;
    for (int32_t s = 0; s < ns; ++s) {
        const int32_t sPrev = maxi(0, s - 1);
        const int32_t sNext = mini(ns - 1, s + 1);
        const float dx = outX[sNext] - outX[sPrev];
        const float dz = outZ[sNext] - outZ[sPrev];
        const float dy = outY[sNext] - outY[sPrev];
        const float hLen = maxf(1e-5f, hypot2f(dx, dz));

        outTanX[s] = dx / hLen;
        outTanZ[s] = dz / hLen;
        outNormX[s] = -outTanZ[s];
        outNormZ[s] =  outTanX[s];

        const float slopePct = (absf(dy) / hLen) * 100.0f;
        if (slopePct > maxSlopePct) maxSlopePct = slopePct;
    }

    for (int32_t s = 0; s < ns; ++s) {
        float kappa = 0.0f;
        if (s > 0 && s < ns - 1) {
            const float dtx = outTanX[s + 1] - outTanX[s - 1];
            const float dtz = outTanZ[s + 1] - outTanZ[s - 1];
            const float ds = maxf(1e-4f, outArcDist[s + 1] - outArcDist[s - 1]);
            const float signedCross = outTanX[s] * dtz - outTanZ[s] * dtx;
            kappa = signedCross / ds;
            if (absf(kappa) > 1e-4f) {
                const float r = 1.0f / absf(kappa);
                if (r < minR) minR = r;
            }
        }
        outCurvature[s] = kappa;
        outBankRad[s] = clampf(kappa * 0.45f, -0.08f, 0.08f);
    }

    outSampleCount = ns;
    outMinTurnRadius = minR;
    outMaxSlopePct = maxSlopePct;
    return ns;
}

int32_t RoadCurvatureSplineKernel::solveIntersectionFillet(
    float cornerX, float cornerZ,
    float dirAx, float dirAz,
    float dirBx, float dirBz,
    float filletRadius
) noexcept {
    const float lenA = hypot2f(dirAx, dirAz);
    const float lenB = hypot2f(dirBx, dirBz);
    if (lenA < 1e-5f || lenB < 1e-5f || filletRadius <= 0.1f) return 0;

    const float uAx = dirAx / lenA, uAz = dirAz / lenA;
    const float uBx = dirBx / lenB, uBz = dirBz / lenB;
    const float cosAng = clampf(uAx * uBx + uAz * uBz, -0.9995f, 0.9995f);

    // Angle between rays = theta; tangent distance = R / tan(theta / 2)
    const float sinHalf = sqrtf_fast(maxf(1e-6f, (1.0f - cosAng) * 0.5f));
    const float cosHalf = sqrtf_fast(maxf(1e-6f, (1.0f + cosAng) * 0.5f));
    if (sinHalf < 0.02f || cosHalf < 0.02f) return 0; // Nearly parallel/degenerate

    const float tanDist = filletRadius * (cosHalf / sinHalf);
    const float centerDist = filletRadius / sinHalf;

    // Bisector direction between uA and uB
    const float bisRawX = uAx + uBx;
    const float bisRawZ = uAz + uBz;
    const float bisLen = hypot2f(bisRawX, bisRawZ);
    if (bisLen < 1e-5f) return 0;
    const float bisX = bisRawX / bisLen;
    const float bisZ = bisRawZ / bisLen;

    outFilletAx = cornerX + uAx * tanDist;
    outFilletAz = cornerZ + uAz * tanDist;
    outFilletBx = cornerX + uBx * tanDist;
    outFilletBz = cornerZ + uBz * tanDist;
    outFilletCx = cornerX + bisX * centerDist;
    outFilletCz = cornerZ + bisZ * centerDist;
    outFilletSweepRad = PI - (2.0f * atan2f_det(sinHalf, cosHalf));
    return 1;
}

} // namespace arscity::spatial
