#include "core/audio/ProceduralAudioDspKernel.hpp"

namespace arscity::audio {

using namespace arscity::math;

void ProceduralAudioDspKernel::reset() noexcept {
    outFrames = 0;
    outRms = 0.0f;
    outPeak = 0.0f;
}

float ProceduralAudioDspKernel::nextUniform01() noexcept {
    rng ^= (rng << 13);
    rng ^= (rng >> 17);
    rng ^= (rng << 5);
    return static_cast<float>(rng & 0x00FFFFFFu) / static_cast<float>(0x01000000u);
}

float ProceduralAudioDspKernel::nextWhiteBipolar() noexcept {
    return nextUniform01() * 2.0f - 1.0f;
}

float ProceduralAudioDspKernel::softClipTanh(float x) noexcept {
    if (x > 3.0f) return 1.0f;
    if (x < -3.0f) return -1.0f;
    const float x2 = x * x;
    return clampf(x * (27.0f + x2) / (27.0f + 9.0f * x2), -1.0f, 1.0f);
}

void ProceduralAudioDspKernel::BiquadState::configureLPF(float fc, float q, float fs) noexcept {
    const float safeFs = maxf(8000.0f, fs);
    const float w0 = TWO_PI * clampf(fc, 30.0f, safeFs * 0.44f) / safeFs;
    const float c = cosf_det(w0);
    const float s = sinf_det(w0);
    const float alpha = s / (2.0f * maxf(0.15f, q));
    const float a0 = 1.0f + alpha;
    b0 = ((1.0f - c) * 0.5f) / a0;
    b1 = (1.0f - c) / a0;
    b2 = b0;
    a1 = (-2.0f * c) / a0;
    a2 = (1.0f - alpha) / a0;
}

void ProceduralAudioDspKernel::BiquadState::configureBPF(float fc, float q, float fs) noexcept {
    const float safeFs = maxf(8000.0f, fs);
    const float w0 = TWO_PI * clampf(fc, 30.0f, safeFs * 0.44f) / safeFs;
    const float c = cosf_det(w0);
    const float s = sinf_det(w0);
    const float alpha = s / (2.0f * maxf(0.20f, q));
    const float a0 = 1.0f + alpha;
    b0 = alpha / a0;
    b1 = 0.0f;
    b2 = -alpha / a0;
    a1 = (-2.0f * c) / a0;
    a2 = (1.0f - alpha) / a0;
}

void ProceduralAudioDspKernel::BiquadState::configureHPF(float fc, float q, float fs) noexcept {
    const float safeFs = maxf(8000.0f, fs);
    const float w0 = TWO_PI * clampf(fc, 25.0f, safeFs * 0.44f) / safeFs;
    const float c = cosf_det(w0);
    const float s = sinf_det(w0);
    const float alpha = s / (2.0f * maxf(0.15f, q));
    const float a0 = 1.0f + alpha;
    b0 = ((1.0f + c) * 0.5f) / a0;
    b1 = -(1.0f + c) / a0;
    b2 = b0;
    a1 = (-2.0f * c) / a0;
    a2 = (1.0f - alpha) / a0;
}

float ProceduralAudioDspKernel::BiquadState::process(float x) noexcept {
    const float y = b0 * x + b1 * x1 + b2 * x2 - a1 * y1 - a2 * y2;
    x2 = x1; x1 = x;
    y2 = y1; y1 = y;
    return y;
}

int32_t ProceduralAudioDspKernel::synthesizeSoundEffect(
    int32_t soundCode,
    int32_t frameCount,
    float sampleRate,
    float intensity,
    float windSpeed,
    uint32_t seed
) noexcept {
    reset();
    const int32_t n = maxi(64, mini(MAX_DSP_FRAMES, frameCount));
    const float fs = clampf(sampleRate, 8000.0f, 96000.0f);
    const float gain = clampf(intensity, 0.05f, 1.50f);
    const float wind = clampf(windSpeed, 0.1f, 5.0f);
    rng = seed ? (seed ^ 0xA3C59AC3u) : 0x51A9F321u;
    outFrames = n;

    // Filter banks
    BiquadState lpfL, lpfR, bpfL, bpfR, hpfL, hpfR;
    lpfL.resetState(); lpfR.resetState();
    bpfL.resetState(); bpfR.resetState();
    hpfL.resetState(); hpfR.resetState();

    // Paul Kellet pink-noise 3-pole accumulators
    float pkB0L = 0, pkB1L = 0, pkB2L = 0;
    float pkB0R = 0, pkB1R = 0, pkB2R = 0;
    float brownL = 0, brownR = 0;

    // Modal / FM states
    float plinkEnv = 0.0f, plinkFreq = 1600.0f, plinkPhase = 0.0f;
    float chirpTimer = 0.0f, chirpEnv = 0.0f, chirpPhase = 0.0f, chirpBaseHz = 2600.0f;
    float modalPhase1 = 0.0f, modalPhase2 = 0.0f, modalPhase3 = 0.0f;

    if (soundCode == SOUND_RAIN_BED) {
        hpfL.configureHPF(260.0f, 0.707f, fs);
        hpfR.configureHPF(260.0f, 0.707f, fs);
        lpfL.configureLPF(4200.0f + wind * 550.0f, 0.65f, fs);
        lpfR.configureLPF(4200.0f + wind * 550.0f, 0.65f, fs);
    } else if (soundCode == SOUND_WIND_AMBIENT) {
        bpfL.configureBPF(340.0f + wind * 95.0f, 2.2f, fs);
        bpfR.configureBPF(370.0f + wind * 95.0f, 2.2f, fs);
    } else if (soundCode == SOUND_TROPICAL_AMBIENCE) {
        bpfL.configureBPF(520.0f, 0.9f, fs);
        bpfR.configureBPF(580.0f, 0.9f, fs);
    } else if (soundCode == SOUND_URBAN_TRAFFIC) {
        lpfL.configureLPF(220.0f, 0.85f, fs);
        lpfR.configureLPF(240.0f, 0.85f, fs);
        bpfL.configureBPF(900.0f, 1.4f, fs);
        bpfR.configureBPF(940.0f, 1.4f, fs);
    } else if (soundCode == SOUND_FOOTSTEP_CONCRETE) {
        lpfL.configureLPF(680.0f, 0.90f, fs);
        lpfR.configureLPF(680.0f, 0.90f, fs);
    } else if (soundCode == SOUND_FOOTSTEP_WOOD) {
        bpfL.configureBPF(290.0f, 3.8f, fs);
        bpfR.configureBPF(310.0f, 3.8f, fs);
    } else if (soundCode == SOUND_FOOTSTEP_GRASS) {
        hpfL.configureHPF(1200.0f, 0.70f, fs);
        hpfR.configureHPF(1250.0f, 0.70f, fs);
        lpfL.configureLPF(5200.0f, 0.75f, fs);
        lpfR.configureLPF(5200.0f, 0.75f, fs);
    }

    const float invFs = 1.0f / fs;
    double sumSq = 0.0;
    float peak = 0.0f;

    for (int32_t i = 0; i < n; ++i) {
        const float t = static_cast<float>(i) * invFs;
        const float wL = nextWhiteBipolar();
        const float wR = nextWhiteBipolar();

        // Pink noise approx
        pkB0L = 0.99765f * pkB0L + wL * 0.0990460f;
        pkB1L = 0.96300f * pkB1L + wL * 0.2965164f;
        pkB2L = 0.57000f * pkB2L + wL * 1.0526913f;
        const float pinkL = (pkB0L + pkB1L + pkB2L + wL * 0.1848f) * 0.16f;

        pkB0R = 0.99765f * pkB0R + wR * 0.0990460f;
        pkB1R = 0.96300f * pkB1R + wR * 0.2965164f;
        pkB2R = 0.57000f * pkB2R + wR * 1.0526913f;
        const float pinkR = (pkB0R + pkB1R + pkB2R + wR * 0.1848f) * 0.16f;

        brownL = clampf(brownL * 0.992f + wL * 0.06f, -1.0f, 1.0f);
        brownR = clampf(brownR * 0.992f + wR * 0.06f, -1.0f, 1.0f);

        float sL = 0.0f, sR = 0.0f;

        if (soundCode == SOUND_RAIN_BED) {
            if (nextUniform01() < 0.0022f * gain) {
                plinkEnv = 0.28f;
                plinkFreq = 1100.0f + nextUniform01() * 1900.0f;
            }
            plinkPhase += TWO_PI * plinkFreq * invFs;
            if (plinkPhase > TWO_PI) plinkPhase -= TWO_PI;
            const float drop = sinf_det(plinkPhase) * plinkEnv;
            plinkEnv *= 0.993f;
            sL = lpfL.process(hpfL.process(pinkL)) * 1.35f + drop * 0.45f;
            sR = lpfR.process(hpfR.process(pinkR)) * 1.35f + drop * 0.38f;
        } else if (soundCode == SOUND_WIND_AMBIENT) {
            const float swell = 0.55f + 0.45f * sinf_det(t * (1.2f + wind * 0.3f));
            sL = (bpfL.process(brownL * 2.2f) + brownL * 0.25f) * swell;
            sR = (bpfR.process(brownR * 2.2f) + brownR * 0.25f) * swell;
        } else if (soundCode == SOUND_TROPICAL_AMBIENCE) {
            // Subtle breeze foliage + Indonesian tropical songbird chirps
            chirpTimer -= invFs;
            if (chirpTimer <= 0.0f) {
                chirpTimer = 0.22f + nextUniform01() * 0.35f;
                chirpEnv = 0.35f;
                chirpBaseHz = 2200.0f + nextUniform01() * 1400.0f;
            }
            const float fMod = chirpBaseHz * (1.0f + 0.18f * sinf_det(t * 44.0f));
            chirpPhase += TWO_PI * fMod * invFs;
            if (chirpPhase > TWO_PI) chirpPhase -= TWO_PI;
            const float bird = sinf_det(chirpPhase) * chirpEnv;
            chirpEnv *= 0.9975f;
            const float cicada = sinf_det(t * TWO_PI * 4400.0f) * (0.03f + 0.02f * sinf_det(t * 28.0f));
            sL = bpfL.process(pinkL) * 0.70f + bird * 0.40f + cicada;
            sR = bpfR.process(pinkR) * 0.70f + bird * 0.32f + cicada * 0.9f;
        } else if (soundCode == SOUND_URBAN_TRAFFIC) {
            const float hum = sinf_det(t * TWO_PI * 62.0f) * 0.14f + sinf_det(t * TWO_PI * 94.0f) * 0.09f;
            sL = lpfL.process(brownL * 2.4f) + bpfL.process(pinkL) * 0.45f + hum;
            sR = lpfR.process(brownR * 2.4f) + bpfR.process(pinkR) * 0.45f + hum;
        } else if (soundCode == SOUND_FOOTSTEP_CONCRETE || soundCode == SOUND_FOOTSTEP_WOOD || soundCode == SOUND_FOOTSTEP_GRASS) {
            const float env = clampf(1.0f - t / maxf(0.06f, static_cast<float>(n) * invFs), 0.0f, 1.0f);
            const float sharpEnv = env * env * env;
            if (soundCode == SOUND_FOOTSTEP_CONCRETE) {
                modalPhase1 += TWO_PI * 135.0f * invFs;
                sL = (lpfL.process(wL) * 0.85f + sinf_det(modalPhase1) * 0.45f) * sharpEnv;
                sR = (lpfR.process(wR) * 0.85f + sinf_det(modalPhase1) * 0.45f) * sharpEnv;
            } else if (soundCode == SOUND_FOOTSTEP_WOOD) {
                modalPhase1 += TWO_PI * 195.0f * invFs;
                modalPhase2 += TWO_PI * 330.0f * invFs;
                const float knock = (sinf_det(modalPhase1) * 0.55f + sinf_det(modalPhase2) * 0.35f) * sharpEnv;
                sL = bpfL.process(wL) * 0.50f * sharpEnv + knock;
                sR = bpfR.process(wR) * 0.50f * sharpEnv + knock;
            } else {
                const float rustleEnv = sinf_det(clampf(t * 16.0f, 0.0f, PI)) * env;
                sL = lpfL.process(hpfL.process(wL)) * 1.4f * rustleEnv;
                sR = lpfR.process(hpfR.process(wR)) * 1.4f * rustleEnv;
            }
        } else {
            // SOUND_UI_PLACE_CHIME: warm major pentatonic bell triad (C5 + E5 + G5)
            const float bellEnv = clampf(1.0f - t / maxf(0.15f, static_cast<float>(n) * invFs), 0.0f, 1.0f);
            const float dec = bellEnv * bellEnv;
            modalPhase1 += TWO_PI * 523.25f * invFs;
            modalPhase2 += TWO_PI * 659.25f * invFs;
            modalPhase3 += TWO_PI * 783.99f * invFs;
            const float tone = (sinf_det(modalPhase1) * 0.50f + sinf_det(modalPhase2) * 0.32f + sinf_det(modalPhase3) * 0.24f) * dec;
            sL = tone;
            sR = tone * 0.96f;
        }

        const float outL = softClipTanh(sL * gain);
        const float outR = softClipTanh(sR * gain);
        outLeft[i] = outL;
        outRight[i] = outR;

        const float absMax = maxf(absf(outL), absf(outR));
        if (absMax > peak) peak = absMax;
        sumSq += static_cast<double>(outL * outL + outR * outR) * 0.5;
    }

    outPeak = peak;
    outRms = static_cast<float>(sqrtf_fast(static_cast<float>(sumSq / static_cast<double>(n))));
    return n;
}

} // namespace arscity::audio
