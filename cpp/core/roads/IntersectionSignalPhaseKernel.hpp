#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::roads {

constexpr int32_t MAX_SIGNAL_JUNCTIONS = 128;

enum SignalPhaseState : int32_t {
    SIG_NS_GREEN_EW_RED  = 0,
    SIG_NS_AMBER_EW_RED  = 1,
    SIG_ALL_RED_CLEAR_1  = 2,
    SIG_NS_RED_EW_GREEN  = 3,
    SIG_NS_RED_EW_AMBER  = 4,
    SIG_ALL_RED_CLEAR_2  = 5,
    SIG_PED_SCRAMBLE     = 6,
};

/**
 * Pure freestanding C++20 Adaptive Multi-Leg Intersection Signal Phase & Pedestrian Crosswalk FSM Kernel.
 * Steps synchronized green/amber/all-red clearance + dedicated pedestrian scramble phases
 * across up to 128 road junctions, dynamically extending green hold based on queue demand.
 */
class IntersectionSignalPhaseKernel {
public:
    float juncX[MAX_SIGNAL_JUNCTIONS], juncZ[MAX_SIGNAL_JUNCTIONS];
    float greenNsSec[MAX_SIGNAL_JUNCTIONS], greenEwSec[MAX_SIGNAL_JUNCTIONS];
    float timerSec[MAX_SIGNAL_JUNCTIONS];
    int32_t phaseState[MAX_SIGNAL_JUNCTIONS];
    int32_t queueNs[MAX_SIGNAL_JUNCTIONS], queueEw[MAX_SIGNAL_JUNCTIONS], queuePed[MAX_SIGNAL_JUNCTIONS];
    uint8_t allowNsDrive[MAX_SIGNAL_JUNCTIONS], allowEwDrive[MAX_SIGNAL_JUNCTIONS], allowPedWalk[MAX_SIGNAL_JUNCTIONS];
    float stopHoldFactor[MAX_SIGNAL_JUNCTIONS];
    int32_t junctionCount = 0;

    int32_t outActiveNsGreen = 0;
    int32_t outActiveEwGreen = 0;
    int32_t outActivePedWalk = 0;

    constexpr IntersectionSignalPhaseKernel() noexcept = default;

    void reset() noexcept;

    int32_t addJunction(float x, float z, float nsDuration, float ewDuration, float initialOffsetSec) noexcept;
    void setJunctionQueues(int32_t idx, int32_t nsVehicles, int32_t ewVehicles, int32_t waitingPeds) noexcept;

    /**
     * Advances all junction signal FSM timers by `dtSec` with adaptive green extension
     * and safety all-red intervals between conflicting legs. Returns `junctionCount`.
     */
    int32_t stepSignals(float dtSec, float emergencyOverrideFactor) noexcept;
};

} // namespace arscity::roads
