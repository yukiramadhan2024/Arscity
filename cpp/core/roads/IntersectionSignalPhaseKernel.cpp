#include "core/roads/IntersectionSignalPhaseKernel.hpp"

namespace arscity::roads {

using namespace arscity::math;

void IntersectionSignalPhaseKernel::reset() noexcept {
    junctionCount = 0;
    outActiveNsGreen = 0;
    outActiveEwGreen = 0;
    outActivePedWalk = 0;
}

int32_t IntersectionSignalPhaseKernel::addJunction(
    float x, float z,
    float nsDuration, float ewDuration,
    float initialOffsetSec
) noexcept {
    if (junctionCount >= MAX_SIGNAL_JUNCTIONS) return junctionCount;
    const int32_t idx = junctionCount++;
    juncX[idx] = x; juncZ[idx] = z;
    greenNsSec[idx] = clampf(nsDuration, 8.0f, 60.0f);
    greenEwSec[idx] = clampf(ewDuration, 8.0f, 60.0f);
    timerSec[idx] = maxf(0.0f, initialOffsetSec);
    phaseState[idx] = SIG_NS_GREEN_EW_RED;
    queueNs[idx] = 0;
    queueEw[idx] = 0;
    queuePed[idx] = 0;
    allowNsDrive[idx] = 1;
    allowEwDrive[idx] = 0;
    allowPedWalk[idx] = 0;
    stopHoldFactor[idx] = 0.0f;
    return junctionCount;
}

void IntersectionSignalPhaseKernel::setJunctionQueues(
    int32_t idx, int32_t nsVehicles, int32_t ewVehicles, int32_t waitingPeds
) noexcept {
    if (idx < 0 || idx >= junctionCount) return;
    queueNs[idx] = maxi(0, nsVehicles);
    queueEw[idx] = maxi(0, ewVehicles);
    queuePed[idx] = maxi(0, waitingPeds);
}

int32_t IntersectionSignalPhaseKernel::stepSignals(
    float dtSec,
    float emergencyOverrideFactor
) noexcept {
    const float dt = clampf(dtSec, 0.0f, 2.0f) * clampf(emergencyOverrideFactor, 0.5f, 3.0f);
    outActiveNsGreen = 0;
    outActiveEwGreen = 0;
    outActivePedWalk = 0;

    constexpr float AMBER_SEC = 3.0f;
    constexpr float ALL_RED_SEC = 1.5f;
    constexpr float PED_WALK_SEC = 9.0f;

    for (int32_t i = 0; i < junctionCount; ++i) {
        timerSec[i] += dt;

        // Adaptive green extension: +1.5s per queued vehicle up to +10s
        const float nsMax = greenNsSec[i] + minf(10.0f, static_cast<float>(queueNs[i]) * 1.5f);
        const float ewMax = greenEwSec[i] + minf(10.0f, static_cast<float>(queueEw[i]) * 1.5f);

        // Allow multi-phase transitions cleanly across large dt steps via bounded loop
        for (int iter = 0; iter < 6; ++iter) {
            const int32_t st = phaseState[i];
            float dur = nsMax;
            if (st == SIG_NS_AMBER_EW_RED || st == SIG_NS_RED_EW_AMBER) dur = AMBER_SEC;
            else if (st == SIG_ALL_RED_CLEAR_1 || st == SIG_ALL_RED_CLEAR_2) dur = ALL_RED_SEC;
            else if (st == SIG_NS_RED_EW_GREEN) dur = ewMax;
            else if (st == SIG_PED_SCRAMBLE) dur = PED_WALK_SEC;

            if (timerSec[i] < dur) break;
            timerSec[i] -= dur;

            if (st == SIG_NS_GREEN_EW_RED) phaseState[i] = SIG_NS_AMBER_EW_RED;
            else if (st == SIG_NS_AMBER_EW_RED) phaseState[i] = SIG_ALL_RED_CLEAR_1;
            else if (st == SIG_ALL_RED_CLEAR_1) phaseState[i] = SIG_NS_RED_EW_GREEN;
            else if (st == SIG_NS_RED_EW_GREEN) phaseState[i] = SIG_NS_RED_EW_AMBER;
            else if (st == SIG_NS_RED_EW_AMBER) phaseState[i] = SIG_ALL_RED_CLEAR_2;
            else if (st == SIG_ALL_RED_CLEAR_2) {
                phaseState[i] = (queuePed[i] > 0) ? SIG_PED_SCRAMBLE : SIG_NS_GREEN_EW_RED;
            } else {
                phaseState[i] = SIG_NS_GREEN_EW_RED;
            }
        }

        const int32_t finalSt = phaseState[i];
        allowNsDrive[i] = (finalSt == SIG_NS_GREEN_EW_RED) ? 1 : 0;
        allowEwDrive[i] = (finalSt == SIG_NS_RED_EW_GREEN) ? 1 : 0;
        allowPedWalk[i] = (finalSt == SIG_PED_SCRAMBLE || finalSt == SIG_NS_GREEN_EW_RED || finalSt == SIG_NS_RED_EW_GREEN) ? 1 : 0;

        if (finalSt == SIG_NS_GREEN_EW_RED) ++outActiveNsGreen;
        if (finalSt == SIG_NS_RED_EW_GREEN) ++outActiveEwGreen;
        if (finalSt == SIG_PED_SCRAMBLE) ++outActivePedWalk;

        // Smooth deceleration hold factor during amber / all-red
        if (finalSt == SIG_ALL_RED_CLEAR_1 || finalSt == SIG_ALL_RED_CLEAR_2 || finalSt == SIG_PED_SCRAMBLE) {
            stopHoldFactor[i] = 1.0f;
        } else if (finalSt == SIG_NS_AMBER_EW_RED || finalSt == SIG_NS_RED_EW_AMBER) {
            stopHoldFactor[i] = clampf(timerSec[i] / AMBER_SEC, 0.25f, 1.0f);
        } else {
            stopHoldFactor[i] = 0.0f;
        }
    }

    return junctionCount;
}

} // namespace arscity::roads
