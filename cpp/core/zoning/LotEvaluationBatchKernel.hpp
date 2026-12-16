#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::zoning {

constexpr int32_t MAX_EVAL_LOTS = 512;
constexpr int32_t MAX_EVAL_BLDS = 512;

enum LotViolationBits : uint32_t {
    VBIT_NONE    = 0u,
    VBIT_KDB     = 1u << 0,
    VBIT_KLB     = 1u << 1,
    VBIT_KDH     = 1u << 2,
    VBIT_GSB     = 1u << 3,
    VBIT_FLOORS  = 1u << 4,
    VBIT_PARKING = 1u << 5,
};

/**
 * Pure freestanding C++20 Batch Regulatory & Aesthetic Logic Engine (A1-A10) Lot Evaluator.
 * Evaluates 512 lots x 512 buildings in one contiguous zero-GC pass: footprint containment,
 * KDB%, KLB, KDH%, GSB setbacks, parking adequacy, SCS stormwater runoff, violation bitmask,
 * and composite urban design score [0..100].
 */
class LotEvaluationBatchKernel {
public:
    // Input Lot table
    float lotCx[MAX_EVAL_LOTS], lotCz[MAX_EVAL_LOTS];
    float lotW[MAX_EVAL_LOTS], lotD[MAX_EVAL_LOTS], lotYaw[MAX_EVAL_LOTS];
    float lotMaxKdb[MAX_EVAL_LOTS], lotMaxKlb[MAX_EVAL_LOTS], lotMinKdh[MAX_EVAL_LOTS];
    float lotMinGsbFront[MAX_EVAL_LOTS], lotMinGsbSide[MAX_EVAL_LOTS];
    int32_t lotMaxFloors[MAX_EVAL_LOTS], lotReqParking[MAX_EVAL_LOTS], lotHasParking[MAX_EVAL_LOTS];
    float lotPavedArea[MAX_EVAL_LOTS];
    int32_t lotCount = 0;

    // Input Building footprint table
    float bldCx[MAX_EVAL_BLDS], bldCz[MAX_EVAL_BLDS];
    float bldW[MAX_EVAL_BLDS], bldD[MAX_EVAL_BLDS];
    int32_t bldFloors[MAX_EVAL_BLDS];
    int32_t bldCount = 0;

    // Per-lot Evaluation Outputs
    float outAreaM2[MAX_EVAL_LOTS];
    float outFootprintM2[MAX_EVAL_LOTS];
    float outTotalFloorM2[MAX_EVAL_LOTS];
    float outKdbPct[MAX_EVAL_LOTS];
    float outKlb[MAX_EVAL_LOTS];
    float outKdhPct[MAX_EVAL_LOTS];
    float outRunoffCoeff[MAX_EVAL_LOTS];
    float outAestheticScore[MAX_EVAL_LOTS];
    uint32_t outViolationMask[MAX_EVAL_LOTS];
    int32_t outContainedCount[MAX_EVAL_LOTS];

    // Citywide Aggregate Outputs
    float outCityMeanScore = 100.0f;
    float outCityMeanKdh = 40.0f;
    int32_t outCompliantLotCount = 0;
    int32_t outViolatingLotCount = 0;

    constexpr LotEvaluationBatchKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Evaluates all populated lots against populated buildings and returns total compliant lots.
     */
    int32_t evaluateAllLots() noexcept;
};

} // namespace arscity::zoning
