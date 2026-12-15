#pragma once

#include <stdint.h>
#include <stddef.h>

#if defined(__wasm_simd128__)
#include <wasm_simd128.h>
#endif

namespace arscity::math {

constexpr float PI = 3.14159265358979323846f;
constexpr float TWO_PI = 6.28318530717958647692f;
constexpr float HALF_PI = 1.57079632679489661923f;
constexpr float RAD_TO_DEG = 57.2957795130823208768f;
constexpr float DEG_TO_RAD = 0.01745329251994329577f;

inline float absf(float x) noexcept {
#if defined(__clang__) || defined(__GNUC__)
    return __builtin_fabsf(x);
#else
    return x < 0.0f ? -x : x;
#endif
}

inline float minf(float a, float b) noexcept { return a < b ? a : b; }
inline float maxf(float a, float b) noexcept { return a > b ? a : b; }
inline int32_t mini(int32_t a, int32_t b) noexcept { return a < b ? a : b; }
inline int32_t maxi(int32_t a, int32_t b) noexcept { return a > b ? a : b; }

inline float clampf(float v, float lo, float hi) noexcept {
    return v < lo ? lo : (v > hi ? hi : v);
}

inline float lerpf(float a, float b, float t) noexcept {
    return a + (b - a) * t;
}

inline float smoothstepf(float x, float edge0, float edge1) noexcept {
    const float span = edge1 - edge0;
    if (absf(span) < 1e-7f) return x >= edge1 ? 1.0f : 0.0f;
    const float t = clampf((x - edge0) / span, 0.0f, 1.0f);
    return t * t * (3.0f - 2.0f * t);
}

inline float floorf_fast(float x) noexcept {
#if defined(__clang__) || defined(__GNUC__)
    return __builtin_floorf(x);
#else
    int32_t i = static_cast<int32_t>(x);
    return (x < static_cast<float>(i)) ? static_cast<float>(i - 1) : static_cast<float>(i);
#endif
}

inline float sqrtf_fast(float x) noexcept {
    if (x <= 0.0f) return 0.0f;
#if defined(__clang__) || defined(__GNUC__)
    return __builtin_sqrtf(x);
#else
    // Newton-Raphson fallback for compilers without builtin sqrtf
    float g = x * 0.5f + 0.5f;
    for (int i = 0; i < 6; ++i) g = 0.5f * (g + x / g);
    return g;
#endif
}

inline float hypot2f(float x, float y) noexcept {
    return sqrtf_fast(x * x + y * y);
}

/**
 * Deterministic freestanding sine (7th-order minimax polynomial on [-PI/2, PI/2], max error < 1.5e-6).
 * Identical bit-for-bit across native x86_64 and freestanding wasm32-simd128.
 */
inline float sinf_det(float x) noexcept {
    // Range reduce to [-PI, PI]
    float k = floorf_fast((x + PI) / TWO_PI);
    float r = x - k * TWO_PI;
    // Reflect to [-PI/2, PI/2]
    if (r > HALF_PI) r = PI - r;
    else if (r < -HALF_PI) r = -PI - r;
    const float r2 = r * r;
    return r * (1.0f + r2 * (-0.1666665668f + r2 * (0.0083330251f + r2 * (-0.0001980741f + r2 * 0.0000026019f))));
}

inline float cosf_det(float x) noexcept {
    return sinf_det(x + HALF_PI);
}

inline float atanf_det(float z) noexcept {
    // Rational approximation accurate to < 5e-6 across [-1, 1], extended by identity for |z| > 1
    const float az = absf(z);
    if (az > 1.0f) {
        const float inv = 1.0f / az;
        const float inv2 = inv * inv;
        const float poly = inv * (0.99997726f + inv2 * (-0.33262347f + inv2 * (0.19354346f + inv2 * (-0.11643287f + inv2 * (0.05265332f - inv2 * 0.01172120f)))));
        const float res = HALF_PI - poly;
        return z < 0.0f ? -res : res;
    }
    const float z2 = z * z;
    return z * (0.99997726f + z2 * (-0.33262347f + z2 * (0.19354346f + z2 * (-0.11643287f + z2 * (0.05265332f - z2 * 0.01172120f)))));
}

inline float atan2f_det(float y, float x) noexcept {
    if (x > 0.0f) return atanf_det(y / x);
    if (x < 0.0f) {
        return y >= 0.0f ? (atanf_det(y / x) + PI) : (atanf_det(y / x) - PI);
    }
    if (y > 0.0f) return HALF_PI;
    if (y < 0.0f) return -HALF_PI;
    return 0.0f;
}

inline float asinf_det(float x) noexcept {
    const float cx = clampf(x, -1.0f, 1.0f);
    return atan2f_det(cx, sqrtf_fast(maxf(0.0f, 1.0f - cx * cx)));
}

inline float acosf_det(float x) noexcept {
    const float cx = clampf(x, -1.0f, 1.0f);
    return atan2f_det(sqrtf_fast(maxf(0.0f, 1.0f - cx * cx)), cx);
}

inline float roundf_det(float x) noexcept {
    return x >= 0.0f ? floorf_fast(x + 0.5f) : -floorf_fast(-x + 0.5f);
}

inline uint32_t floatBitsToU32(float f) noexcept {
    union { float f; uint32_t u; } v{f};
    return v.u;
}

inline float u32ToFloatBits(uint32_t u) noexcept {
    union { uint32_t u; float f; } v{u};
    return v.f;
}

/**
 * Deterministic freestanding log2f using IEEE-754 exponent extraction + minimax polynomial on [1, 2).
 * Accuracy < 2e-5 across all positive floats; 0 libm imports in standalone wasm32.
 */
inline float log2f_det(float x) noexcept {
    if (x <= 0.0f) return -126.0f;
    const uint32_t bits = floatBitsToU32(x);
    const int32_t exp = static_cast<int32_t>((bits >> 23) & 0xFFu) - 127;
    const float m = u32ToFloatBits((bits & 0x007FFFFFu) | 0x3F800000u); // m in [1, 2)
    // Reduce to y = (m - 1) / (m + 1) in [0, 1/3) for rapid ln(m) = 2 * (y + y^3/3 + y^5/5 + y^7/7)
    const float y = (m - 1.0f) / (m + 1.0f);
    const float y2 = y * y;
    const float lnM = 2.0f * y * (1.0f + y2 * (0.33333334f + y2 * (0.20000000f + y2 * 0.14285715f)));
    return static_cast<float>(exp) + lnM * 1.4426950408889634f;
}

inline float log10f_det(float x) noexcept {
    return log2f_det(x) * 0.3010299956639812f;
}

/**
 * Deterministic freestanding exp2f using integer/fractional split + 5th-order polynomial on [0, 1).
 */
inline float exp2f_det(float x) noexcept {
    const float cx = clampf(x, -120.0f, 120.0f);
    const float fl = floorf_fast(cx);
    const int32_t xi = static_cast<int32_t>(fl);
    const float f = cx - fl; // in [0, 1)
    // 2^f = exp(f * ln2)
    const float u = f * 0.6931471805599453f;
    const float poly = 1.0f + u * (1.0f + u * (0.5f + u * (0.16666667f + u * (0.04166667f + u * 0.00833333f))));
    const uint32_t expBits = static_cast<uint32_t>(xi + 127) << 23;
    return u32ToFloatBits(expBits) * poly;
}

inline float pow10f_det(float x) noexcept {
    return exp2f_det(x * 3.3219280948873623f);
}

inline float powf_det(float base, float exp) noexcept {
    if (base <= 0.0f) return 0.0f;
    return exp2f_det(exp * log2f_det(base));
}

inline float dampf(float current, float target, float lambda, float dt) noexcept {
    // Exponential damping approximation without libm expf: 1 - exp(-lambda * dt)
    const float a = lambda * dt;
    const float t = clampf(a / (1.0f + a + 0.48f * a * a + 0.235f * a * a * a), 0.0f, 1.0f);
    return lerpf(current, target, t);
}

inline float seededHash(float n) noexcept {
    const float x = sinf_det(n * 127.1f + 311.7f) * 43758.5453123f;
    return x - floorf_fast(x);
}

inline float seededHashPed(float n) noexcept {
    const float x = sinf_det(n * 91.3f + 217.9f) * 43758.5453123f;
    return x - floorf_fast(x);
}

struct Vec3 {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;

    constexpr Vec3() noexcept = default;
    constexpr Vec3(float px, float py, float pz) noexcept : x(px), y(py), z(pz) {}

    inline Vec3 operator+(const Vec3& o) const noexcept { return {x + o.x, y + o.y, z + o.z}; }
    inline Vec3 operator-(const Vec3& o) const noexcept { return {x - o.x, y - o.y, z - o.z}; }
    inline Vec3 operator*(float s) const noexcept { return {x * s, y * s, z * s}; }

    inline float lengthSq() const noexcept { return x * x + y * y + z * z; }
    inline float length() const noexcept { return sqrtf_fast(lengthSq()); }

    inline Vec3 normalized(const Vec3& fallback = {0.0f, 0.0f, 1.0f}) const noexcept {
        const float lSq = lengthSq();
        if (lSq < 1e-10f) return fallback;
        const float inv = 1.0f / sqrtf_fast(lSq);
        return {x * inv, y * inv, z * inv};
    }

    static inline float dot(const Vec3& a, const Vec3& b) noexcept {
        return a.x * b.x + a.y * b.y + a.z * b.z;
    }

    static inline Vec3 cross(const Vec3& a, const Vec3& b) noexcept {
        return {
            a.y * b.z - a.z * b.y,
            a.z * b.x - a.x * b.z,
            a.x * b.y - a.y * b.x
        };
    }

    static inline float distSq(const Vec3& a, const Vec3& b) noexcept {
        const float dx = a.x - b.x;
        const float dy = a.y - b.y;
        const float dz = a.z - b.z;
        return dx * dx + dy * dy + dz * dz;
    }
};

struct Quat {
    float x = 0.0f;
    float y = 0.0f;
    float z = 0.0f;
    float w = 1.0f;

    constexpr Quat() noexcept = default;
    constexpr Quat(float qx, float qy, float qz, float qw) noexcept : x(qx), y(qy), z(qz), w(qw) {}

    inline Quat normalized() const noexcept {
        const float lSq = x * x + y * y + z * z + w * w;
        if (lSq < 1e-10f) return {0.0f, 0.0f, 0.0f, 1.0f};
        const float inv = 1.0f / sqrtf_fast(lSq);
        return {x * inv, y * inv, z * inv, w * inv};
    }

    inline Quat operator*(const Quat& b) const noexcept {
        return {
            x * b.w + w * b.x + y * b.z - z * b.y,
            y * b.w + w * b.y + z * b.x - x * b.z,
            z * b.w + w * b.z + x * b.y - y * b.x,
            w * b.w - x * b.x - y * b.y - z * b.z
        };
    }

    inline Vec3 rotate(const Vec3& v) const noexcept {
        const float ix = w * v.x + y * v.z - z * v.y;
        const float iy = w * v.y + z * v.x - x * v.z;
        const float iz = w * v.z + x * v.y - y * v.x;
        const float iw = -x * v.x - y * v.y - z * v.z;
        return {
            ix * w + iw * -x + iy * -z - iz * -y,
            iy * w + iw * -y + iz * -x - ix * -z,
            iz * w + iw * -z + ix * -y - iy * -x
        };
    }

    // Matches THREE.Quaternion.setFromEuler(new THREE.Euler(rx, ry, rz, 'YXZ'))
    static inline Quat fromEulerYXZ(float rx, float ry, float rz) noexcept {
        const float c1 = cosf_det(rx * 0.5f), s1 = sinf_det(rx * 0.5f);
        const float c2 = cosf_det(ry * 0.5f), s2 = sinf_det(ry * 0.5f);
        const float c3 = cosf_det(rz * 0.5f), s3 = sinf_det(rz * 0.5f);
        return {
            s1 * c2 * c3 + c1 * s2 * s3,
            c1 * s2 * c3 - s1 * c2 * s3,
            c1 * c2 * s3 - s1 * s2 * c3,
            c1 * c2 * c3 + s1 * s2 * s3
        };
    }

    // Matches THREE.Quaternion.setFromEuler(new THREE.Euler(rx, ry, rz, 'XYZ'))
    static inline Quat fromEulerXYZ(float rx, float ry, float rz) noexcept {
        const float c1 = cosf_det(rx * 0.5f), s1 = sinf_det(rx * 0.5f);
        const float c2 = cosf_det(ry * 0.5f), s2 = sinf_det(ry * 0.5f);
        const float c3 = cosf_det(rz * 0.5f), s3 = sinf_det(rz * 0.5f);
        return {
            s1 * c2 * c3 + c1 * s2 * s3,
            c1 * s2 * c3 - s1 * c2 * s3,
            c1 * c2 * s3 + s1 * s2 * c3,
            c1 * c2 * c3 - s1 * s2 * s3
        };
    }

    // Matches THREE.Matrix4.makeBasis(right, up, fwd) -> setFromRotationMatrix
    static inline Quat fromBasis(const Vec3& right, const Vec3& up, const Vec3& fwd) noexcept {
        const float m11 = right.x, m12 = up.x, m13 = fwd.x;
        const float m21 = right.y, m22 = up.y, m23 = fwd.y;
        const float m31 = right.z, m32 = up.z, m33 = fwd.z;
        const float trace = m11 + m22 + m33;
        if (trace > 0.0f) {
            const float s = 0.5f / sqrtf_fast(trace + 1.0f);
            return {(m32 - m23) * s, (m13 - m31) * s, (m21 - m12) * s, 0.25f / s};
        } else if (m11 > m22 && m11 > m33) {
            const float s = 2.0f * sqrtf_fast(1.0f + m11 - m22 - m33);
            return {0.25f * s, (m12 + m21) / s, (m13 + m31) / s, (m32 - m23) / s};
        } else if (m22 > m33) {
            const float s = 2.0f * sqrtf_fast(1.0f + m22 - m11 - m33);
            return {(m12 + m21) / s, 0.25f * s, (m23 + m32) / s, (m13 - m31) / s};
        } else {
            const float s = 2.0f * sqrtf_fast(1.0f + m33 - m11 - m22);
            return {(m13 + m31) / s, (m23 + m32) / s, 0.25f * s, (m21 - m12) / s};
        }
    }
};

/**
 * Writes a column-major 4x4 TRS matrix directly into a flat float[16] slot matching THREE.Matrix4.compose().
 * Uses WASM SIMD128 column scaling when compiled with -msimd128.
 */
inline void writeComposeMat4(float* out16, const Vec3& pos, const Quat& q, const Vec3& scale) noexcept {
    const float x = q.x, y = q.y, z = q.z, w = q.w;
    const float x2 = x + x, y2 = y + y, z2 = z + z;
    const float xx = x * x2, xy = x * y2, xz = x * z2;
    const float yy = y * y2, yz = y * z2, zz = z * z2;
    const float wx = w * x2, wy = w * y2, wz = w * z2;

#if defined(__wasm_simd128__)
    const v128_t c0 = wasm_f32x4_mul(wasm_f32x4_make(1.0f - (yy + zz), xy + wz, xz - wy, 0.0f), wasm_f32x4_splat(scale.x));
    const v128_t c1 = wasm_f32x4_mul(wasm_f32x4_make(xy - wz, 1.0f - (xx + zz), yz + wx, 0.0f), wasm_f32x4_splat(scale.y));
    const v128_t c2 = wasm_f32x4_mul(wasm_f32x4_make(xz + wy, yz - wx, 1.0f - (xx + yy), 0.0f), wasm_f32x4_splat(scale.z));
    const v128_t c3 = wasm_f32x4_make(pos.x, pos.y, pos.z, 1.0f);
    wasm_v128_store(out16 + 0, c0);
    wasm_v128_store(out16 + 4, c1);
    wasm_v128_store(out16 + 8, c2);
    wasm_v128_store(out16 + 12, c3);
#else
    out16[0]  = (1.0f - (yy + zz)) * scale.x;
    out16[1]  = (xy + wz) * scale.x;
    out16[2]  = (xz - wy) * scale.x;
    out16[3]  = 0.0f;

    out16[4]  = (xy - wz) * scale.y;
    out16[5]  = (1.0f - (xx + zz)) * scale.y;
    out16[6]  = (yz + wx) * scale.y;
    out16[7]  = 0.0f;

    out16[8]  = (xz + wy) * scale.z;
    out16[9]  = (yz - wx) * scale.z;
    out16[10] = (1.0f - (xx + yy)) * scale.z;
    out16[11] = 0.0f;

    out16[12] = pos.x;
    out16[13] = pos.y;
    out16[14] = pos.z;
    out16[15] = 1.0f;
#endif
}

inline Vec3 sampleCubicBezier(const Vec3& p0, const Vec3& p1, const Vec3& p2, const Vec3& p3, float t) noexcept {
    const float u = 1.0f - t;
    const float tt = t * t;
    const float uu = u * u;
    const float uuu = uu * u;
    const float ttt = tt * t;
    const float w1 = 3.0f * uu * t;
    const float w2 = 3.0f * u * tt;
    return {
        uuu * p0.x + w1 * p1.x + w2 * p2.x + ttt * p3.x,
        uuu * p0.y + w1 * p1.y + w2 * p2.y + ttt * p3.y,
        uuu * p0.z + w1 * p1.z + w2 * p2.z + ttt * p3.z
    };
}

inline float pointToSegmentDist2D(float px, float pz, float ax, float az, float bx, float bz) noexcept {
    const float dx = bx - ax;
    const float dz = bz - az;
    const float lenSq = dx * dx + dz * dz;
    if (lenSq < 1e-6f) return hypot2f(px - ax, pz - az);
    const float t = clampf(((px - ax) * dx + (pz - az) * dz) / lenSq, 0.0f, 1.0f);
    const float cx = ax + dx * t;
    const float cz = az + dz * t;
    return hypot2f(px - cx, pz - cz);
}

} // namespace arscity::math
