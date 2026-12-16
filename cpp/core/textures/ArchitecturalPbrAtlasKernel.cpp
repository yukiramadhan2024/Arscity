#include "core/textures/ArchitecturalPbrAtlasKernel.hpp"

namespace arscity::textures {

using namespace arscity::math;

void ArchitecturalPbrAtlasKernel::reset() noexcept {
    outDim = 0;
    outMinRoughness = 1.0f;
    outMeanRoughness = 0.92f;
    outMaxRoughness = 1.0f;
}

float ArchitecturalPbrAtlasKernel::hash2dPeriodic(int32_t ix, int32_t iy, int32_t period, uint32_t seed) noexcept {
    const int32_t p = maxi(1, period);
    int32_t wx = ix % p; if (wx < 0) wx += p;
    int32_t wy = iy % p; if (wy < 0) wy += p;
    uint32_t h = static_cast<uint32_t>(wx) * 374761393u + static_cast<uint32_t>(wy) * 668265263u + seed * 2147483647u;
    h = (h ^ (h >> 13)) * 1274126177u;
    h ^= (h >> 16);
    return static_cast<float>(h & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
}

float ArchitecturalPbrAtlasKernel::valueNoisePeriodic(float u, float v, float freq, uint32_t seed) noexcept {
    const int32_t period = maxi(1, static_cast<int32_t>(floorf_fast(freq + 0.5f)));
    const float fx = u * static_cast<float>(period);
    const float fy = v * static_cast<float>(period);
    const int32_t x0 = static_cast<int32_t>(floorf_fast(fx));
    const int32_t y0 = static_cast<int32_t>(floorf_fast(fy));
    const float tx = fx - static_cast<float>(x0);
    const float ty = fy - static_cast<float>(y0);
    const float sx = tx * tx * (3.0f - 2.0f * tx);
    const float sy = ty * ty * (3.0f - 2.0f * ty);

    const float v00 = hash2dPeriodic(x0,     y0,     period, seed);
    const float v10 = hash2dPeriodic(x0 + 1, y0,     period, seed);
    const float v01 = hash2dPeriodic(x0,     y0 + 1, period, seed);
    const float v11 = hash2dPeriodic(x0 + 1, y0 + 1, period, seed);
    return lerpf(lerpf(v00, v10, sx), lerpf(v01, v11, sx), sy);
}

float ArchitecturalPbrAtlasKernel::fbmPeriodic(float u, float v, float baseFreq, int32_t octaves, uint32_t seed) noexcept {
    float sum = 0.0f;
    float amp = 0.5f;
    float norm = 0.0f;
    float f = baseFreq;
    for (int32_t o = 0; o < octaves; ++o) {
        sum += amp * valueNoisePeriodic(u, v, f, seed + static_cast<uint32_t>(o * 97));
        norm += amp;
        amp *= 0.5f;
        f *= 2.0f;
    }
    return (norm > 1e-6f) ? (sum / norm) : 0.5f;
}

int32_t ArchitecturalPbrAtlasKernel::generateArchitecturalMaterial(
    int32_t matCode,
    int32_t dim,
    float wetnessFactor,
    uint32_t seed
) noexcept {
    reset();
    const int32_t d = maxi(8, mini(MAX_ATLAS_DIM, dim));
    const float wet = clampf(wetnessFactor, 0.0f, 1.0f);
    outDim = d;

    float minR = 1.0f, maxR = 0.0f;
    double sumR = 0.0;

    auto fracf = [](float x) noexcept -> float {
        return x - floorf_fast(x);
    };

    for (int32_t y = 0; y < d; ++y) {
        const float v = static_cast<float>(y) / static_cast<float>(d);
        for (int32_t x = 0; x < d; ++x) {
            const float u = static_cast<float>(x) / static_cast<float>(d);
            const int32_t pidx = y * d + x;

            // Multi-scale periodic value noises
            const float lowFbm = fbmPeriodic(u, v, 3.0f, 3, seed + 11u);
            const float midFbm = fbmPeriodic(u, v, 8.0f, 3, seed + 53u);

            float rCol = 0.7f, gCol = 0.7f, bCol = 0.7f;
            float height = 0.5f;
            float rough = 0.92f;

            if (matCode == MAT_GENTENG_TERRACOTTA) {
                // Indonesian clay roof tiles: arched wave along U + overlapping row steps along V
                const float tileU = fracf(u * 8.0f);
                const float tileV = fracf(v * 6.0f);
                const float arch = sinf_det(tileU * PI);
                const float stepH = tileV * 0.70f + arch * 0.30f;
                const float shadowBand = (tileV < 0.09f) ? 0.62f : 1.0f;
                const float tileTint = 0.88f + 0.16f * hash2dPeriodic(static_cast<int32_t>(u * 8.0f), static_cast<int32_t>(v * 6.0f), 8, seed);
                rCol = (0.64f * tileTint) * shadowBand * (0.85f + 0.15f * midFbm);
                gCol = (0.28f * tileTint) * shadowBand * (0.85f + 0.15f * midFbm);
                bCol = (0.14f * tileTint) * shadowBand;
                height = clampf(stepH * shadowBand, 0.05f, 1.0f);
                rough = (wet <= 0.0001f) ? clampf(0.90f + 0.06f * midFbm, 0.90f, 0.97f) : lerpf(0.92f, 0.42f, wet);
            } else if (matCode == MAT_BATU_ALAM_ANDESITE) {
                // Running-bond split natural stone ashlar blocks
                const int32_t row = static_cast<int32_t>(floorf_fast(v * 6.0f));
                const float staggerU = fracf(u * 3.0f + (row & 1 ? 0.5f : 0.0f));
                const float tileV = fracf(v * 6.0f);
                const bool isJoint = (staggerU < 0.06f || staggerU > 0.94f || tileV < 0.08f || tileV > 0.92f);
                const float blockTone = 0.82f + 0.28f * hash2dPeriodic(static_cast<int32_t>(u * 3.0f), row, 6, seed + 7u);
                const float stoneBase = (isJoint ? 0.24f : 0.40f * blockTone) * (0.85f + 0.25f * midFbm);
                rCol = stoneBase * 0.96f;
                gCol = stoneBase * 0.99f;
                bCol = stoneBase * 1.03f;
                height = isJoint ? 0.15f : clampf(0.55f + 0.40f * midFbm, 0.2f, 1.0f);
                rough = (wet <= 0.0001f) ? clampf(0.91f + 0.05f * midFbm, 0.90f, 0.98f) : lerpf(0.93f, 0.36f, wet);
            } else if (matCode == MAT_ROSTER_TERRACOTTA) {
                // Terracotta breeze block perforated geometric grid
                const float cellU = absf(fracf(u * 4.0f) - 0.5f) * 2.0f;
                const float cellV = absf(fracf(v * 4.0f) - 0.5f) * 2.0f;
                const float border = maxf(cellU, cellV);
                const float diag = absf(cellU - cellV);
                const bool solidFrame = (border > 0.68f) || (diag < 0.16f);
                if (solidFrame) {
                    rCol = 0.72f * (0.90f + 0.15f * lowFbm);
                    gCol = 0.38f * (0.90f + 0.15f * lowFbm);
                    bCol = 0.26f;
                    height = 0.88f;
                } else {
                    rCol = 0.14f; gCol = 0.16f; bCol = 0.19f;
                    height = 0.08f;
                }
                rough = (wet <= 0.0001f) ? 0.93f : lerpf(0.93f, 0.50f, wet);
            } else if (matCode == MAT_KISI_KAYU_TEAK) {
                // Tropical vertical timber louver slats + wood grain rings
                const float slat = fracf(u * 8.0f);
                const bool gap = (slat < 0.12f || slat > 0.88f);
                const float grain = sinf_det((u * 32.0f + midFbm * 2.5f) * PI) * 0.5f + 0.5f;
                const float shade = gap ? 0.28f : (0.82f + 0.22f * grain);
                rCol = 0.48f * shade;
                gCol = 0.29f * shade;
                bCol = 0.16f * shade;
                height = gap ? 0.12f : (0.72f + 0.22f * grain);
                rough = (wet <= 0.0001f) ? clampf(0.90f + 0.04f * grain, 0.90f, 0.96f) : lerpf(0.91f, 0.45f, wet);
            } else if (matCode == MAT_CONBLOCK_PAVING) {
                // Interlocking herringbone / square plaza pavers + sand joint
                const int32_t ix = static_cast<int32_t>(floorf_fast(u * 6.0f));
                const int32_t iy = static_cast<int32_t>(floorf_fast(v * 6.0f));
                const float cu = fracf(u * 6.0f);
                const float cv = fracf(v * 6.0f);
                const bool joint = (cu < 0.08f || cu > 0.92f || cv < 0.08f || cv > 0.92f);
                const float var = 0.88f + 0.20f * hash2dPeriodic(ix, iy, 6, seed + 19u);
                if (joint) {
                    rCol = 0.44f; gCol = 0.42f; bCol = 0.39f;
                    height = 0.22f;
                } else {
                    rCol = 0.56f * var; gCol = 0.58f * var; bCol = 0.61f * var;
                    height = 0.78f + 0.14f * midFbm;
                }
                rough = (wet <= 0.0001f) ? 0.92f : lerpf(0.92f, 0.34f, wet);
            } else if (matCode == MAT_BETON_EKSPOS) {
                // Board-formed architectural concrete with formwork seams + tie holes
                const float seamV = fracf(v * 4.0f);
                const float seamShade = (seamV < 0.05f) ? 0.78f : 1.0f;
                const float base = (0.64f + 0.14f * lowFbm + 0.06f * midFbm) * seamShade;
                rCol = base * 0.98f; gCol = base; bCol = base * 1.02f;
                height = clampf(0.62f * seamShade + 0.20f * midFbm, 0.1f, 1.0f);
                rough = (wet <= 0.0001f) ? clampf(0.90f + 0.05f * lowFbm, 0.90f, 0.96f) : lerpf(0.91f, 0.40f, wet);
            } else if (matCode == MAT_WET_ASPHALT_PUDDLE) {
                // Daylight urban asphalt (#38414D) + low-frequency smooth puddle mask (NO glitter noise!)
                const float base = 0.22f + 0.06f * lowFbm + 0.03f * midFbm;
                // Smooth low-frequency mask strictly free of high-frequency pixel spikes
                const float puddleSignal = smoothstepf(lowFbm, 0.52f, 0.68f) * wet;
                const float darken = lerpf(1.0f, 0.66f, clampf(wet * 0.75f + puddleSignal * 0.35f, 0.0f, 1.0f));
                rCol = base * 0.92f * darken;
                gCol = base * 1.02f * darken;
                bCol = base * 1.16f * darken;
                height = lerpf(0.45f + 0.25f * lowFbm, 0.30f, puddleSignal);
                // Strict invariant: dry asphalt (wetnessFactor == 0) >= 0.90 everywhere!
                rough = (wet <= 0.0001f)
                    ? clampf(0.91f + 0.03f * lowFbm, 0.90f, 0.96f)
                    : clampf(lerpf(0.91f, 0.28f, clampf(wet * 0.65f + puddleSignal * 0.65f, 0.0f, 1.0f)), 0.18f, 0.96f);
            } else {
                // MAT_TERRAZZO_INTERIOR: warm cream matrix with smooth pastel stone flecks
                const int32_t fx = static_cast<int32_t>(floorf_fast(u * 12.0f));
                const int32_t fy = static_cast<int32_t>(floorf_fast(v * 12.0f));
                const float chipH = hash2dPeriodic(fx, fy, 12, seed + 131u);
                const float cu = fracf(u * 12.0f) - 0.5f;
                const float cv = fracf(v * 12.0f) - 0.5f;
                const bool isChip = (chipH > 0.62f) && ((cu * cu + cv * cv) < 0.09f);
                if (isChip) {
                    rCol = (chipH > 0.85f) ? 0.82f : 0.48f;
                    gCol = (chipH > 0.85f) ? 0.52f : 0.60f;
                    bCol = (chipH > 0.85f) ? 0.56f : 0.72f;
                    rough = 0.42f;
                } else {
                    rCol = 0.91f + 0.03f * lowFbm;
                    gCol = 0.89f + 0.03f * lowFbm;
                    bCol = 0.85f + 0.02f * lowFbm;
                    rough = (wet <= 0.0001f) ? 0.90f : 0.45f;
                }
                height = 0.65f + 0.10f * midFbm;
            }

            if (rough < minR) minR = rough;
            if (rough > maxR) maxR = rough;
            sumR += static_cast<double>(rough);

            outAlbedoRgba[pidx * 4 + 0] = static_cast<uint8_t>(clampf(rCol * 255.0f, 0.0f, 255.0f));
            outAlbedoRgba[pidx * 4 + 1] = static_cast<uint8_t>(clampf(gCol * 255.0f, 0.0f, 255.0f));
            outAlbedoRgba[pidx * 4 + 2] = static_cast<uint8_t>(clampf(bCol * 255.0f, 0.0f, 255.0f));
            outAlbedoRgba[pidx * 4 + 3] = 255u;

            outRoughnessU8[pidx] = static_cast<uint8_t>(clampf(rough * 255.0f, 0.0f, 255.0f));
            outHeightU8[pidx]    = static_cast<uint8_t>(clampf(height * 255.0f, 0.0f, 255.0f));
        }
    }

    outMinRoughness = minR;
    outMaxRoughness = maxR;
    outMeanRoughness = static_cast<float>(sumR / static_cast<double>(d * d));
    return d * d;
}

} // namespace arscity::textures
