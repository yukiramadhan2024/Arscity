#include "core/textures/PbrTextureKernel.hpp"
#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::textures {

using namespace arscity::math;

namespace {

inline uint8_t toByte(float v) noexcept {
    const float c = clampf(v, 0.0f, 255.0f);
    return static_cast<uint8_t>(roundf_det(c));
}

} // namespace

void PbrTextureKernel::synthesizePbrMaps(
    int32_t w,
    int32_t h,
    float normalStrength,
    int32_t blurPasses,
    int32_t inputIs255Range
) noexcept {
    if (w <= 0 || h <= 0 || w * h > MAX_PBR_PIXELS) return;
    width = w;
    height = h;
    const int32_t total = w * h;

    // 1. Copy input into heightSmoothed, normalizing 0..255 -> 0..1 if needed
    const float invIn = inputIs255Range ? (1.0f / 255.0f) : 1.0f;
    int32_t iNorm = 0;
#if defined(__wasm_simd128__)
    const v128_t vInvIn = wasm_f32x4_splat(invIn);
    const v128_t vZero = wasm_f32x4_splat(0.0f);
    const v128_t vOne = wasm_f32x4_splat(1.0f);
    for (; iNorm + 4 <= total; iNorm += 4) {
        v128_t v = wasm_f32x4_mul(wasm_v128_load(heightIn + iNorm), vInvIn);
        v = wasm_f32x4_min(wasm_f32x4_max(v, vZero), vOne);
        wasm_v128_store(heightSmoothed + iNorm, v);
    }
#endif
    for (; iNorm < total; ++iNorm) {
        heightSmoothed[iNorm] = clampf(heightIn[iNorm] * invIn, 0.0f, 1.0f);
    }

    // 2. Periodic 3x3 Gaussian blur (matches ProceduralTextureGen.smoothHeightField exactly)
    const bool pow2W = (w & (w - 1)) == 0;
    const bool pow2H = (h & (h - 1)) == 0;
    const int32_t maskW = w - 1;
    const int32_t maskH = h - 1;

    // Ping-pong between heightSmoothed (src) and heightIn (dst) during blur, then ensure final sits in heightSmoothed
    float* src = heightSmoothed;
    float* dst = heightIn;
    const int32_t safePasses = maxi(0, mini(8, blurPasses));

    for (int32_t pass = 0; pass < safePasses; ++pass) {
        for (int32_t y = 0; y < h; ++y) {
            const int32_t yPrev = (pow2H ? ((y - 1) & maskH) : ((y - 1 + h) % h)) * w;
            const int32_t yCurr = y * w;
            const int32_t yNext = (pow2H ? ((y + 1) & maskH) : ((y + 1) % h)) * w;

            // Left boundary x = 0
            {
                const int32_t xPrev = pow2W ? ((w - 1) & maskW) : (w - 1);
                const int32_t xNext = w > 1 ? 1 : 0;
                const float sum =
                    src[yPrev + xPrev] + 2.0f * src[yPrev] + src[yPrev + xNext] +
                    2.0f * src[yCurr + xPrev] + 4.0f * src[yCurr] + 2.0f * src[yCurr + xNext] +
                    src[yNext + xPrev] + 2.0f * src[yNext] + src[yNext + xNext];
                dst[yCurr] = sum * 0.0625f;
            }

            int32_t x = 1;
#if defined(__wasm_simd128__)
            const v128_t vTwo = wasm_f32x4_splat(2.0f);
            const v128_t vFour = wasm_f32x4_splat(4.0f);
            const v128_t vNorm = wasm_f32x4_splat(0.0625f);
            for (; x + 4 <= w - 1; x += 4) {
                const v128_t tl = wasm_v128_load(src + yPrev + x - 1);
                const v128_t t  = wasm_v128_load(src + yPrev + x);
                const v128_t tr = wasm_v128_load(src + yPrev + x + 1);
                const v128_t l  = wasm_v128_load(src + yCurr + x - 1);
                const v128_t c  = wasm_v128_load(src + yCurr + x);
                const v128_t r  = wasm_v128_load(src + yCurr + x + 1);
                const v128_t bl = wasm_v128_load(src + yNext + x - 1);
                const v128_t b  = wasm_v128_load(src + yNext + x);
                const v128_t br = wasm_v128_load(src + yNext + x + 1);

                const v128_t edgeCorners = wasm_f32x4_add(wasm_f32x4_add(tl, tr), wasm_f32x4_add(bl, br));
                const v128_t edgeCross = wasm_f32x4_mul(vTwo, wasm_f32x4_add(wasm_f32x4_add(t, l), wasm_f32x4_add(r, b)));
                const v128_t sum = wasm_f32x4_add(wasm_f32x4_add(edgeCorners, edgeCross), wasm_f32x4_mul(vFour, c));
                wasm_v128_store(dst + yCurr + x, wasm_f32x4_mul(sum, vNorm));
            }
#endif
            for (; x < w; ++x) {
                const int32_t xPrev = pow2W ? ((x - 1) & maskW) : ((x - 1 + w) % w);
                const int32_t xNext = pow2W ? ((x + 1) & maskW) : ((x + 1) % w);

                const float sum =
                    src[yPrev + xPrev] + 2.0f * src[yPrev + x] + src[yPrev + xNext] +
                    2.0f * src[yCurr + xPrev] + 4.0f * src[yCurr + x] + 2.0f * src[yCurr + xNext] +
                    src[yNext + xPrev] + 2.0f * src[yNext + x] + src[yNext + xNext];
                dst[yCurr + x] = sum * 0.0625f;
            }
        }
        float* tmp = src;
        src = dst;
        dst = tmp;
    }

    if (src != heightSmoothed) {
        for (int32_t i = 0; i < total; ++i) {
            heightSmoothed[i] = src[i];
        }
    }

    // 3. Periodic 3x3 Sobel Tangent-Space Normal + Cavity AO + Micro-Roughness + Height RGBA
    const float nzBase = (255.0f * 3.0f) / maxf(0.25f, normalStrength);
    const float inv255x8 = 1.0f / (255.0f * 8.0f);

    auto writeSobelPixel = [&](int32_t yCurr, int32_t x, float dX, float dY, float mc, float nx, float ny, float nz) noexcept {
        const int32_t pIdx = (yCurr + x) * 4;
        normalRGBA[pIdx + 0] = toByte((nx * 0.5f + 0.5f) * 255.0f);
        normalRGBA[pIdx + 1] = toByte((ny * 0.5f + 0.5f) * 255.0f);
        normalRGBA[pIdx + 2] = toByte((nz * 0.5f + 0.5f) * 255.0f);
        normalRGBA[pIdx + 3] = 255;

        const uint8_t hByte = toByte(mc * 255.0f);
        heightRGBA[pIdx + 0] = hByte;
        heightRGBA[pIdx + 1] = hByte;
        heightRGBA[pIdx + 2] = hByte;
        heightRGBA[pIdx + 3] = 255;

        uint8_t aoByte;
        uint8_t rByte;
        if (inputIs255Range) {
            rByte = toByte(lerpf(0.90f, 0.40f, mc) * 255.0f);
            aoByte = toByte(clampf(0.35f + mc * 0.65f, 0.20f, 1.0f) * 255.0f);
        } else {
            const float dxNorm = dX * inv255x8;
            const float dyNorm = dY * inv255x8;
            const float slopeMag = dxNorm * dxNorm + dyNorm * dyNorm;
            const float depthOcc = clampf(mc / 0.40f, 0.20f, 1.0f);
            const float creviceOcc = clampf(1.0f - slopeMag * 2.0f, 0.35f, 1.0f);
            aoByte = toByte(depthOcc * creviceOcc * 255.0f);

            const float roughFactor = lerpf(0.95f, 0.42f, smoothstepf(mc, 0.20f, 0.82f));
            rByte = toByte(roughFactor * 255.0f);
        }

        aoRGBA[pIdx + 0] = aoByte;
        aoRGBA[pIdx + 1] = aoByte;
        aoRGBA[pIdx + 2] = aoByte;
        aoRGBA[pIdx + 3] = 255;

        roughRGBA[pIdx + 0] = rByte;
        roughRGBA[pIdx + 1] = rByte;
        roughRGBA[pIdx + 2] = rByte;
        roughRGBA[pIdx + 3] = 255;
    };

    for (int32_t y = 0; y < h; ++y) {
        const int32_t yPrev = (pow2H ? ((y - 1) & maskH) : ((y - 1 + h) % h)) * w;
        const int32_t yCurr = y * w;
        const int32_t yNext = (pow2H ? ((y + 1) & maskH) : ((y + 1) % h)) * w;

        // Scalar boundary x = 0
        {
            const int32_t xPrev = pow2W ? ((w - 1) & maskW) : (w - 1);
            const int32_t xNext = w > 1 ? 1 : 0;
            const float tl = heightSmoothed[yPrev + xPrev] * 255.0f;
            const float t  = heightSmoothed[yPrev] * 255.0f;
            const float tr = heightSmoothed[yPrev + xNext] * 255.0f;
            const float l  = heightSmoothed[yCurr + xPrev] * 255.0f;
            const float mc = heightSmoothed[yCurr];
            const float r  = heightSmoothed[yCurr + xNext] * 255.0f;
            const float bl = heightSmoothed[yNext + xPrev] * 255.0f;
            const float b  = heightSmoothed[yNext] * 255.0f;
            const float br = heightSmoothed[yNext + xNext] * 255.0f;
            const float dX = (tr + 2.0f * r + br) - (tl + 2.0f * l + bl);
            const float dY = (bl + 2.0f * b + br) - (tl + 2.0f * t + tr);
            const float len = sqrtf_fast(dX * dX + dY * dY + nzBase * nzBase);
            const float invLen = len > 1e-6f ? (1.0f / len) : 1.0f;
            writeSobelPixel(yCurr, 0, dX, dY, mc, -dX * invLen, -dY * invLen, nzBase * invLen);
        }

        int32_t x = 1;
#if defined(__wasm_simd128__)
        const v128_t v255 = wasm_f32x4_splat(255.0f);
        const v128_t vTwo = wasm_f32x4_splat(2.0f);
        const v128_t vNzBase = wasm_f32x4_splat(nzBase);
        const v128_t vNzBaseSq = wasm_f32x4_mul(vNzBase, vNzBase);
        const v128_t vOne = wasm_f32x4_splat(1.0f);
        const v128_t vEps = wasm_f32x4_splat(1e-6f);
        for (; x + 4 <= w - 1; x += 4) {
            const v128_t tl = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yPrev + x - 1), v255);
            const v128_t t  = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yPrev + x), v255);
            const v128_t tr = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yPrev + x + 1), v255);
            const v128_t l  = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yCurr + x - 1), v255);
            const v128_t mcV = wasm_v128_load(heightSmoothed + yCurr + x);
            const v128_t r  = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yCurr + x + 1), v255);
            const v128_t bl = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yNext + x - 1), v255);
            const v128_t b  = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yNext + x), v255);
            const v128_t br = wasm_f32x4_mul(wasm_v128_load(heightSmoothed + yNext + x + 1), v255);

            const v128_t dXV = wasm_f32x4_sub(
                wasm_f32x4_add(wasm_f32x4_add(tr, br), wasm_f32x4_mul(vTwo, r)),
                wasm_f32x4_add(wasm_f32x4_add(tl, bl), wasm_f32x4_mul(vTwo, l))
            );
            const v128_t dYV = wasm_f32x4_sub(
                wasm_f32x4_add(wasm_f32x4_add(bl, br), wasm_f32x4_mul(vTwo, b)),
                wasm_f32x4_add(wasm_f32x4_add(tl, tr), wasm_f32x4_mul(vTwo, t))
            );
            const v128_t lenSqV = wasm_f32x4_add(
                wasm_f32x4_add(wasm_f32x4_mul(dXV, dXV), wasm_f32x4_mul(dYV, dYV)),
                vNzBaseSq
            );
            const v128_t lenV = wasm_f32x4_sqrt(lenSqV);
            const v128_t maskValid = wasm_f32x4_gt(lenV, vEps);
            const v128_t safeInv = wasm_v128_bitselect(wasm_f32x4_div(vOne, wasm_f32x4_max(lenV, vEps)), vOne, maskValid);
            const v128_t nxV = wasm_f32x4_mul(wasm_f32x4_neg(dXV), safeInv);
            const v128_t nyV = wasm_f32x4_mul(wasm_f32x4_neg(dYV), safeInv);
            const v128_t nzV = wasm_f32x4_mul(vNzBase, safeInv);

            alignas(16) float aDx[4], aDy[4], aMc[4], aNx[4], aNy[4], aNz[4];
            wasm_v128_store(aDx, dXV);
            wasm_v128_store(aDy, dYV);
            wasm_v128_store(aMc, mcV);
            wasm_v128_store(aNx, nxV);
            wasm_v128_store(aNy, nyV);
            wasm_v128_store(aNz, nzV);
            for (int32_t lane = 0; lane < 4; ++lane) {
                writeSobelPixel(yCurr, x + lane, aDx[lane], aDy[lane], aMc[lane], aNx[lane], aNy[lane], aNz[lane]);
            }
        }
#endif
        for (; x < w; ++x) {
            const int32_t xPrev = pow2W ? ((x - 1) & maskW) : ((x - 1 + w) % w);
            const int32_t xNext = pow2W ? ((x + 1) & maskW) : ((x + 1) % w);

            const float tl = heightSmoothed[yPrev + xPrev] * 255.0f;
            const float t  = heightSmoothed[yPrev + x] * 255.0f;
            const float tr = heightSmoothed[yPrev + xNext] * 255.0f;

            const float l  = heightSmoothed[yCurr + xPrev] * 255.0f;
            const float mc = heightSmoothed[yCurr + x];
            const float r  = heightSmoothed[yCurr + xNext] * 255.0f;

            const float bl = heightSmoothed[yNext + xPrev] * 255.0f;
            const float b  = heightSmoothed[yNext + x] * 255.0f;
            const float br = heightSmoothed[yNext + xNext] * 255.0f;

            const float dX = (tr + 2.0f * r + br) - (tl + 2.0f * l + bl);
            const float dY = (bl + 2.0f * b + br) - (tl + 2.0f * t + tr);

            const float len = sqrtf_fast(dX * dX + dY * dY + nzBase * nzBase);
            const float invLen = len > 1e-6f ? (1.0f / len) : 1.0f;
            writeSobelPixel(yCurr, x, dX, dY, mc, -dX * invLen, -dY * invLen, nzBase * invLen);
        }
    }
}

} // namespace arscity::textures
