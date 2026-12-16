#include "core/world/AtmosphereWeatherKernel.hpp"

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::world {

using namespace arscity::math;

float AtmosphereWeatherKernel::nextRand01() noexcept {
    rngState ^= (rngState << 13);
    rngState ^= (rngState >> 17);
    rngState ^= (rngState << 5);
    return static_cast<float>(rngState & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
}

void AtmosphereWeatherKernel::evaluateAtmosphereState(
    float hourWib,
    int32_t presetCode,
    int32_t isRaining,
    float dtSec,
    float prevWetness
) noexcept {
    // 1. Solar Elevation from Indonesian WIB hour [0..24]
    const float h = clampf(hourWib, 0.0f, 24.0f);
    const float dayAngle = ((h - 6.0f) / 12.0f) * PI;
    const float sunSin = sinf_det(dayAngle);
    const float sunCos = cosf_det(dayAngle);
    const float sunElev = (h >= 5.5f && h <= 18.5f) ? clampf(sunSin, -0.15f, 1.0f) : -0.35f;

    const float slen = sqrtf_fast(sunCos * sunCos + sunElev * sunElev + 0.09f);
    outSunDir[0] = -sunCos / slen;
    outSunDir[1] = sunElev / slen;
    outSunDir[2] = 0.30f / slen;

    // 2. Night Streetlight & Headlight trigger strictly matching 17:40 - 05:45 WIB
    const float nightFactor = (h >= 17.66f || h <= 5.75f)
        ? 1.0f
        : (h >= 17.0f ? clampf((h - 17.0f) / 0.66f, 0.0f, 1.0f) : 0.0f);
    outNightGlowFactor = nightFactor;

    // 3. Smooth 4-second Wetness Transition
    const float targetWet = (isRaining || presetCode == ATMO_MONSOON_RAIN) ? 1.0f : 0.0f;
    const float maxStep = maxf(0.0f, dtSec) / 4.0f;
    float w = clampf(prevWetness, 0.0f, 1.0f);
    if (w < targetWet) w = minf(targetWet, w + maxStep);
    else if (w > targetWet) w = maxf(targetWet, w - maxStep);
    if (w < 0.0005f && targetWet == 0.0f) w = 0.0f;
    if (w > 0.9995f && targetWet == 1.0f) w = 1.0f;
    outWetnessFactor = w;

    // 4. Dry Matte PBR Protection (>= 0.90 when dry!) & Organic Wet-Asphalt Transition (0.92 -> 0.28)
    outAsphaltRoughness = (w <= 0.0001f) ? 0.92f : lerpf(0.92f, 0.28f, w);
    outAlbedoDarkenScale = (w <= 0.0001f) ? 1.0f : lerpf(1.0f, 0.72f, w);

    // 5. Atmosphere Look-Dev Colors synchronized identically between SkyDome horizon & FogExp2
    float dayZenith[3]  = {0.26f, 0.56f, 0.88f};
    float dayHorizon[3] = {0.83f, 0.93f, 0.98f}; // Soft Seal Blue sky horizon
    float fogDensity = 0.00058f;
    float wind = 0.85f;

    if (presetCode == ATMO_HIGHLAND_MIST) {
        dayHorizon[0] = 0.76f; dayHorizon[1] = 0.83f; dayHorizon[2] = 0.88f;
        fogDensity = 0.0032f;
        wind = 1.10f;
    } else if (presetCode == ATMO_ARCHIPELAGO_SUNSET) {
        dayZenith[0] = 0.34f; dayZenith[1] = 0.36f; dayZenith[2] = 0.58f;
        dayHorizon[0] = 0.96f; dayHorizon[1] = 0.66f; dayHorizon[2] = 0.48f;
        fogDensity = 0.00075f;
        wind = 0.95f;
    } else if (presetCode == ATMO_COASTAL_BREEZE) {
        dayZenith[0] = 0.20f; dayZenith[1] = 0.60f; dayZenith[2] = 0.86f;
        dayHorizon[0] = 0.78f; dayHorizon[1] = 0.94f; dayHorizon[2] = 0.96f;
        wind = 1.35f;
    } else if (presetCode == ATMO_CALDERA_SERENITY) {
        dayHorizon[0] = 0.79f; dayHorizon[1] = 0.90f; dayHorizon[2] = 0.92f;
        fogDensity = 0.0011f;
        wind = 0.65f;
    } else if (presetCode == ATMO_MONSOON_RAIN || isRaining) {
        dayZenith[0] = 0.34f; dayZenith[1] = 0.40f; dayZenith[2] = 0.46f;
        dayHorizon[0] = 0.43f; dayHorizon[1] = 0.48f; dayHorizon[2] = 0.52f;
        fogDensity = 0.0018f;
        wind = 2.25f;
    }

    const float nightHorizon[3] = {0.039f, 0.180f, 0.357f}; // Navy Blue #0A2E5B soft aerial night
    const float nightZenith[3]  = {0.020f, 0.075f, 0.180f};

    for (int c = 0; c < 3; ++c) {
        outZenithRgb[c] = lerpf(dayZenith[c], nightZenith[c], nightFactor);
        const float hor = lerpf(dayHorizon[c], nightHorizon[c], nightFactor);
        outHorizonRgb[c] = hor;
        outFogRgb[c] = hor; // Exact FogExp2 == SkyDome Horizon sync!
    }
    outFogDensity = fogDensity;
    outWindStrength = wind;
}

void AtmosphereWeatherKernel::initRainParticles(int32_t count, float camX, float camZ, float boxHalfSize) noexcept {
    const int32_t n = maxi(0, mini(MAX_RAIN_PARTICLES, count));
    const float span = maxf(10.0f, boxHalfSize * 2.0f);
    for (int32_t i = 0; i < n; ++i) {
        rainPositions[i * 3 + 0] = camX + (nextRand01() - 0.5f) * span;
        rainPositions[i * 3 + 1] = nextRand01() * 60.0f;
        rainPositions[i * 3 + 2] = camZ + (nextRand01() - 0.5f) * span;
    }
}

int32_t AtmosphereWeatherKernel::stepRainParticles(
    int32_t count,
    float dtSec,
    float camX, float camY, float camZ,
    float windX, float windZ,
    float boxHalfSize
) noexcept {
    const int32_t n = maxi(0, mini(MAX_RAIN_PARTICLES, count));
    const float dt = clampf(dtSec, 0.0f, 0.1f);
    const float fallDy = -65.0f * dt;
    const float driftDx = windX * dt;
    const float driftDz = windZ * dt;
    const float span = maxf(10.0f, boxHalfSize * 2.0f);
    const float minY = camY - 5.0f;

    for (int32_t i = 0; i < n; ++i) {
        float px = rainPositions[i * 3 + 0] + driftDx;
        float py = rainPositions[i * 3 + 1] + fallDy;
        float pz = rainPositions[i * 3 + 2] + driftDz;

        if (py < minY) {
            py = camY + 45.0f + nextRand01() * 15.0f;
            px = camX + (nextRand01() - 0.5f) * span;
            pz = camZ + (nextRand01() - 0.5f) * span;
        }
        rainPositions[i * 3 + 0] = px;
        rainPositions[i * 3 + 1] = py;
        rainPositions[i * 3 + 2] = pz;
    }
    return n;
}

int32_t AtmosphereWeatherKernel::synthesizeBiomeHeightfield(
    arscity::terrain::TerrainKernel* terrain,
    int32_t geoPresetCode,
    uint32_t seed
) noexcept {
    if (!terrain || !terrain->hasHeightfield || terrain->segments < 2) return 0;
    const int32_t segs = terrain->segments;
    const int32_t stride = segs + 1;
    const float worldSize = maxf(100.0f, terrain->size);
    const float halfWorld = worldSize * 0.5f;
    const float step = worldSize / static_cast<float>(segs);
    const float phase = static_cast<float>(seed & 0xFFu) * 0.05f;

    for (int32_t iz = 0; iz < stride; ++iz) {
        const float wz = -halfWorld + static_cast<float>(iz) * step;
        for (int32_t ix = 0; ix < stride; ++ix) {
            const float wx = -halfWorld + static_cast<float>(ix) * step;
            const float r = hypot2f(wx, wz) / halfWorld; // normalized [0 .. ~1.4]
            const float ridge1 = absf(sinf_det(wx * 0.018f + phase) * cosf_det(wz * 0.018f - phase));
            const float undulate = sinf_det(wx * 0.012f + phase) + cosf_det(wz * 0.014f + phase);

            float h = 0.4f;
            if (geoPresetCode == 1) {
                const float coastT = clampf((wz + halfWorld * 0.25f) / (halfWorld * 0.5f), -1.0f, 1.0f);
                h = 3.5f - coastT * 6.5f + undulate * 0.65f;
            } else if (geoPresetCode == 2) {
                h = lerpf(8.5f, -5.5f, clampf(r * 1.15f, 0.0f, 1.0f)) + ridge1 * 3.0f;
            } else if (geoPresetCode == 3) {
                const float arch = sinf_det(wx * 0.022f + phase) * cosf_det(wz * 0.022f);
                h = arch * 11.5f + 1.2f;
            } else if (geoPresetCode == 4) {
                h = (1.0f - ridge1) * 32.0f * clampf(r * 1.1f, 0.15f, 1.0f) + undulate * 1.8f;
            } else if (geoPresetCode == 5) {
                const float rimDist = absf(r - 0.52f);
                const float rimH = maxf(0.0f, 1.0f - rimDist * 3.8f) * 28.0f;
                const float basin = (r < 0.32f) ? -3.8f : 1.5f;
                h = basin + rimH + undulate * 0.9f;
            } else {
                h = 0.6f + maxf(0.0f, r - 0.45f) * 14.0f + undulate * 0.7f;
            }
            terrain->heights[iz * stride + ix] = h;
        }
    }

    terrain->updateBiomeColors(false);
    return stride * stride;
}

} // namespace arscity::world
