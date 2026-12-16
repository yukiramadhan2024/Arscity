#include "core/world/SkyDomeLightingKernel.hpp"

namespace arscity::world {

using namespace arscity::math;

void SkyDomeLightingKernel::evaluateSkyLighting(
    float hourWib,
    int32_t isFoggyOrRainy,
    float exposureBiasEv
) noexcept {
    const float h = clampf(hourWib, 0.0f, 24.0f);

    // Determine primary TOD period matching Arscity 4-period SkyDome gradient
    if (h >= 5.25f && h < 8.5f) outPeriodCode = TOD_DAWN_PAGI;
    else if (h >= 8.5f && h < 16.5f) outPeriodCode = TOD_NOON_SIANG;
    else if (h >= 16.5f && h < 18.75f) outPeriodCode = TOD_DUSK_SORE;
    else outPeriodCode = TOD_NIGHT_MALAM;

    // 4-stop keyframe interpolation (Dawn 06:00, Noon 12:00, Dusk 17:45, Night 21:00)
    struct SkyKeyframe {
        float zenith[3];
        float horizon[3];
        float sun[3];
        float ground[3];
        float sunI;
        float hemiI;
        float starVis;
    };

    const SkyKeyframe pagi   = {{0.30f, 0.48f, 0.78f}, {0.95f, 0.80f, 0.68f}, {1.00f, 0.86f, 0.68f}, {0.34f, 0.36f, 0.34f}, 1.25f, 0.72f, 0.15f};
    const SkyKeyframe siang  = {{0.24f, 0.56f, 0.88f}, {0.83f, 0.94f, 0.98f}, {1.00f, 0.97f, 0.92f}, {0.42f, 0.48f, 0.43f}, 1.90f, 0.88f, 0.00f};
    const SkyKeyframe sore   = {{0.28f, 0.32f, 0.56f}, {0.98f, 0.68f, 0.46f}, {1.00f, 0.66f, 0.40f}, {0.30f, 0.28f, 0.25f}, 1.15f, 0.64f, 0.25f};
    const SkyKeyframe malam  = {{0.02f, 0.07f, 0.18f}, {0.04f, 0.18f, 0.36f}, {0.62f, 0.72f, 0.90f}, {0.08f, 0.10f, 0.14f}, 0.28f, 0.40f, 1.00f};

    auto lerpFrame = [&](const SkyKeyframe& a, const SkyKeyframe& b, float t) noexcept {
        const float ft = smoothstepf(clampf(t, 0.0f, 1.0f), 0.0f, 1.0f);
        for (int c = 0; c < 3; ++c) {
            outSkyZenithRgb[c] = lerpf(a.zenith[c], b.zenith[c], ft);
            outSkyHorizonRgb[c] = lerpf(a.horizon[c], b.horizon[c], ft);
            outSunColorRgb[c] = lerpf(a.sun[c], b.sun[c], ft);
            outGroundAmbientRgb[c] = lerpf(a.ground[c], b.ground[c], ft);
        }
        outSunIntensity = lerpf(a.sunI, b.sunI, ft);
        outHemiIntensity = lerpf(a.hemiI, b.hemiI, ft);
        outStarVisibility = lerpf(a.starVis, b.starVis, ft);
    };

    if (h >= 5.0f && h < 8.5f) {
        lerpFrame(malam, pagi, (h - 5.0f) / 1.5f);
        if (h >= 6.5f) lerpFrame(pagi, siang, (h - 6.5f) / 2.0f);
    } else if (h >= 8.5f && h < 16.5f) {
        lerpFrame(siang, siang, 0.0f);
    } else if (h >= 16.5f && h < 19.0f) {
        if (h < 17.75f) lerpFrame(siang, sore, (h - 16.5f) / 1.25f);
        else lerpFrame(sore, malam, (h - 17.75f) / 1.25f);
    } else {
        lerpFrame(malam, malam, 0.0f);
    }

    if (isFoggyOrRainy != 0) {
        outSunIntensity *= 0.48f;
        outHemiIntensity = lerpf(outHemiIntensity, 0.58f, 0.50f);
        outStarVisibility = 0.0f;
        for (int c = 0; c < 3; ++c) {
            outSkyZenithRgb[c] = lerpf(outSkyZenithRgb[c], 0.48f, 0.55f);
            outSkyHorizonRgb[c] = lerpf(outSkyHorizonRgb[c], 0.56f, 0.60f);
        }
    }

    // Window & streetlight night schedule (17:40 - 05:45 WIB)
    outWindowGlowFactor = (h >= 17.66f || h <= 5.75f)
        ? 1.0f
        : (h >= 17.0f ? clampf((h - 17.0f) / 0.66f, 0.0f, 1.0f) : 0.0f);

    // 3 calibrated warm architectural Kelvin window palettes (2700K, 2850K, 3000K; zero cyan neon!)
    outWindowKelvinRgb[0] = 1.00f; outWindowKelvinRgb[1] = 0.72f; outWindowKelvinRgb[2] = 0.42f;
    outWindowKelvinRgb[3] = 1.00f; outWindowKelvinRgb[4] = 0.78f; outWindowKelvinRgb[5] = 0.50f;
    outWindowKelvinRgb[6] = 1.00f; outWindowKelvinRgb[7] = 0.84f; outWindowKelvinRgb[8] = 0.58f;

    // EV scale clamp (base 1.0, user EV shift +-1.0 -> 0.5..2.0)
    const float ev = clampf(exposureBiasEv, -1.5f, 1.5f);
    // Approximate 2^ev cleanly without <cmath> pow: 1 + 0.693*ev + 0.24*ev^2
    outExposureEvScale = clampf(1.0f + 0.693f * ev + 0.240f * ev * ev, 0.35f, 2.85f);
}

int32_t SkyDomeLightingKernel::buildStarfieldDome(int32_t count, float domeRadius, uint32_t seed) noexcept {
    const int32_t n = maxi(0, mini(MAX_SKY_STARS, count));
    const float r = maxf(250.0f, domeRadius);
    uint32_t rng = seed ? seed : 0x8F4C2A1Du;

    auto rand01 = [&]() noexcept -> float {
        rng ^= (rng << 13); rng ^= (rng >> 17); rng ^= (rng << 5);
        return static_cast<float>(rng & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
    };

    for (int32_t i = 0; i < n; ++i) {
        // Uniform upper-cap sampling strictly >= 0.16 above horizon so stars never leak over trees!
        const float sinAlt = lerpf(0.16f, 0.995f, rand01());
        const float cosAlt = sqrtf_fast(maxf(0.0f, 1.0f - sinAlt * sinAlt));
        const float phi = rand01() * TWO_PI;

        starPosX[i] = r * cosAlt * cosf_det(phi);
        starPosY[i] = r * sinAlt;
        starPosZ[i] = r * cosAlt * sinf_det(phi);
        starBrightness[i] = lerpf(0.45f, 1.0f, rand01());
    }
    outStarCount = n;
    return n;
}

} // namespace arscity::world
