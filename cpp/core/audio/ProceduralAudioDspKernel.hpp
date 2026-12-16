#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::audio {

constexpr int32_t MAX_DSP_FRAMES = 16384;

enum AudioSoundCode : int32_t {
    SOUND_RAIN_BED          = 0,
    SOUND_WIND_AMBIENT      = 1,
    SOUND_TROPICAL_AMBIENCE = 2,
    SOUND_URBAN_TRAFFIC     = 3,
    SOUND_FOOTSTEP_CONCRETE = 4,
    SOUND_FOOTSTEP_WOOD     = 5,
    SOUND_FOOTSTEP_GRASS    = 6,
    SOUND_UI_PLACE_CHIME    = 7,
};

/**
 * Pure freestanding C++20 Procedural Audio DSP Synthesizer Kernel.
 * Synthesizes stereo ambient soundscapes (rain pink noise + plink droplets,
 * wind-swept bandpass noise, tropical birdsong/cicada FM chirps, urban rumble),
 * transient footstep impacts, and pentatonic architectural placement chimes.
 * Guarantees soft-clipped finite PCM output strictly inside [-1.0f, 1.0f].
 */
class ProceduralAudioDspKernel {
public:
    float outLeft[MAX_DSP_FRAMES];
    float outRight[MAX_DSP_FRAMES];

    int32_t outFrames = 0;
    float outRms = 0.0f;
    float outPeak = 0.0f;

    constexpr ProceduralAudioDspKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Synthesizes `frameCount` (clamped <= 16384) stereo PCM samples at `sampleRate` Hz.
     * Computes `outRms` and `outPeak`, returning `outFrames`.
     */
    int32_t synthesizeSoundEffect(
        int32_t soundCode,
        int32_t frameCount,
        float sampleRate,
        float intensity,
        float windSpeed,
        uint32_t seed
    ) noexcept;

private:
    struct BiquadState {
        float b0 = 1.0f, b1 = 0.0f, b2 = 0.0f, a1 = 0.0f, a2 = 0.0f;
        float x1 = 0.0f, x2 = 0.0f, y1 = 0.0f, y2 = 0.0f;
        void resetState() noexcept { x1 = x2 = y1 = y2 = 0.0f; }
        void configureLPF(float fc, float q, float fs) noexcept;
        void configureBPF(float fc, float q, float fs) noexcept;
        void configureHPF(float fc, float q, float fs) noexcept;
        float process(float x) noexcept;
    };

    uint32_t rng = 0x51A9F321u;
    float nextWhiteBipolar() noexcept;
    float nextUniform01() noexcept;
    static float softClipTanh(float x) noexcept;
};

} // namespace arscity::audio
