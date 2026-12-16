#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::buildings {

constexpr int32_t MAX_CATALOG_ENTRIES = 128;

enum ZoneCompatibilityBits : uint32_t {
    ZMASK_RESIDENTIAL = 1u << 0,
    ZMASK_COMMERCIAL  = 1u << 1,
    ZMASK_OFFICE      = 1u << 2,
    ZMASK_PUBLIC      = 1u << 3,
    ZMASK_GREEN       = 1u << 4,
    ZMASK_MIXED       = 1u << 5,
    ZMASK_ALL         = 0x3Fu,
};

/**
 * Pure freestanding C++20 Parametric Building Catalog & Lot-Fit Matcher Kernel.
 * Indexes up to 128 Nusantara & contemporary building archetypes with structural footprint,
 * floor bounds, roof/wall archetypes, cost per m2, daylight autonomy, cross-ventilation score,
 * solar PV potential (kWp), and zone eligibility masks.
 */
class CatalogParametricKernel {
public:
    uint32_t entryHash[MAX_CATALOG_ENTRIES];
    float entryMinW[MAX_CATALOG_ENTRIES], entryMaxW[MAX_CATALOG_ENTRIES];
    float entryMinD[MAX_CATALOG_ENTRIES], entryMaxD[MAX_CATALOG_ENTRIES];
    int32_t entryMinFloors[MAX_CATALOG_ENTRIES], entryMaxFloors[MAX_CATALOG_ENTRIES];
    int32_t entryRoofStyle[MAX_CATALOG_ENTRIES];
    float entryCostPerM2[MAX_CATALOG_ENTRIES]; // IDR million / m2
    float entryDaylightScore[MAX_CATALOG_ENTRIES];
    float entryVentScore[MAX_CATALOG_ENTRIES];
    float entrySolarKwpPer100M2[MAX_CATALOG_ENTRIES];
    uint32_t entryZoneMask[MAX_CATALOG_ENTRIES];
    int32_t entryCount = 0;

    // Ranked match results for current lot query
    int32_t outMatchIdx[MAX_CATALOG_ENTRIES];
    float outMatchScore[MAX_CATALOG_ENTRIES];
    float outRecW[MAX_CATALOG_ENTRIES];
    float outRecD[MAX_CATALOG_ENTRIES];
    int32_t outRecFloors[MAX_CATALOG_ENTRIES];
    float outEstCapexIdrM[MAX_CATALOG_ENTRIES];
    int32_t outMatchCount = 0;

    constexpr CatalogParametricKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Populates built-in canonical Indonesian + contemporary archetypes (24 representative
     * templates spanning Hunian, Ruko, Kantor, Joglo, Masjid, Sekolah, Klinik, Pasar, Menara).
     */
    int32_t loadCanonicalTemplates() noexcept;

    int32_t addEntry(
        uint32_t hash,
        float minW, float maxW, float minD, float maxD,
        int32_t minFloors, int32_t maxFloors, int32_t roofStyle,
        float costPerM2, float daylightScore, float ventScore, float solarKwp,
        uint32_t zoneMask
    ) noexcept;

    /**
     * Ranks all eligible catalog entries that satisfy lot width/depth setbacks,
     * `zoneBitMask`, `maxKdbPct`, `maxKlb`, and `maxFloors`. Returns `outMatchCount`.
     */
    int32_t matchCatalogForLot(
        float lotW, float lotD,
        uint32_t zoneBitMask,
        float maxKdbPct,
        float maxKlb,
        int32_t maxFloors,
        int32_t maxResults
    ) noexcept;
};

} // namespace arscity::buildings
