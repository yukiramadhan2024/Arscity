#include "core/buildings/CatalogParametricKernel.hpp"

namespace arscity::buildings {

using namespace arscity::math;

void CatalogParametricKernel::reset() noexcept {
    entryCount = 0;
    outMatchCount = 0;
}

int32_t CatalogParametricKernel::addEntry(
    uint32_t hash,
    float minW, float maxW, float minD, float maxD,
    int32_t minFloors, int32_t maxFloors, int32_t roofStyle,
    float costPerM2, float daylightScore, float ventScore, float solarKwp,
    uint32_t zoneMask
) noexcept {
    if (entryCount >= MAX_CATALOG_ENTRIES) return entryCount;
    const int32_t idx = entryCount++;
    entryHash[idx] = hash;
    entryMinW[idx] = maxf(3.0f, minW);
    entryMaxW[idx] = maxf(entryMinW[idx], maxW);
    entryMinD[idx] = maxf(3.0f, minD);
    entryMaxD[idx] = maxf(entryMinD[idx], maxD);
    entryMinFloors[idx] = maxi(1, minFloors);
    entryMaxFloors[idx] = maxi(entryMinFloors[idx], maxFloors);
    entryRoofStyle[idx] = roofStyle;
    entryCostPerM2[idx] = maxf(1.5f, costPerM2);
    entryDaylightScore[idx] = clampf(daylightScore, 0.0f, 100.0f);
    entryVentScore[idx] = clampf(ventScore, 0.0f, 100.0f);
    entrySolarKwpPer100M2[idx] = clampf(solarKwp, 0.0f, 25.0f);
    entryZoneMask[idx] = zoneMask;
    return entryCount;
}

int32_t CatalogParametricKernel::loadCanonicalTemplates() noexcept {
    entryCount = 0;
    // Hunian Tropis & Villa
    addEntry(0x1001u,  5.0f,  9.0f,  5.5f,  9.5f, 1, 2, 1, 4.2f, 84.0f, 82.0f,  6.5f, ZMASK_RESIDENTIAL | ZMASK_MIXED);
    addEntry(0x1002u,  6.0f, 12.0f,  6.5f, 11.5f, 1, 2, 2, 4.5f, 82.0f, 85.0f,  7.5f, ZMASK_RESIDENTIAL | ZMASK_MIXED);
    addEntry(0x1003u,  8.0f, 16.0f,  8.0f, 15.0f, 1, 3, 0, 5.4f, 88.0f, 92.0f,  8.0f, ZMASK_RESIDENTIAL);
    addEntry(0x1004u, 10.0f, 22.0f, 10.0f, 20.0f, 2, 3, 1, 6.2f, 90.0f, 91.0f,  9.5f, ZMASK_RESIDENTIAL);
    addEntry(0x1005u,  4.5f,  8.0f,  7.0f, 12.0f, 1, 3, 2, 4.1f, 76.0f, 74.0f,  6.0f, ZMASK_RESIDENTIAL | ZMASK_MIXED);
    addEntry(0x1006u,  7.0f, 14.0f,  7.0f, 14.0f, 1, 2, 3, 5.8f, 86.0f, 89.0f,  7.0f, ZMASK_RESIDENTIAL | ZMASK_PUBLIC);
    // Ruko & Perdagangan Jasa
    addEntry(0x2001u,  4.5f,  7.5f, 10.0f, 16.0f, 2, 4, 2, 5.0f, 74.0f, 70.0f,  8.5f, ZMASK_COMMERCIAL | ZMASK_MIXED);
    addEntry(0x2002u,  5.0f,  9.0f, 12.0f, 18.0f, 2, 4, 1, 5.5f, 78.0f, 75.0f,  9.0f, ZMASK_COMMERCIAL | ZMASK_MIXED);
    addEntry(0x2003u,  8.0f, 16.0f,  8.0f, 16.0f, 1, 2, 2, 5.2f, 85.0f, 84.0f, 10.5f, ZMASK_COMMERCIAL | ZMASK_MIXED);
    addEntry(0x2004u, 14.0f, 34.0f, 12.0f, 28.0f, 2, 5, 4, 7.2f, 80.0f, 72.0f, 14.0f, ZMASK_COMMERCIAL);
    addEntry(0x2005u, 10.0f, 24.0f, 12.0f, 24.0f, 1, 2, 5, 4.8f, 92.0f, 95.0f, 12.5f, ZMASK_COMMERCIAL | ZMASK_PUBLIC);
    // Kantor, Podium & Apartemen
    addEntry(0x3001u, 12.0f, 26.0f, 12.0f, 24.0f, 3, 8, 4, 8.5f, 84.0f, 76.0f, 13.0f, ZMASK_OFFICE | ZMASK_MIXED);
    addEntry(0x3002u, 16.0f, 36.0f, 14.0f, 30.0f, 5, 14, 4, 9.8f, 86.0f, 74.0f, 15.0f, ZMASK_OFFICE | ZMASK_COMMERCIAL);
    addEntry(0x3003u, 14.0f, 28.0f, 12.0f, 22.0f, 4, 12, 4, 8.2f, 83.0f, 80.0f, 12.0f, ZMASK_RESIDENTIAL | ZMASK_MIXED);
    // Fasilitas Publik, Budaya, Ibadah & Pendidikan
    addEntry(0x4001u,  9.0f, 20.0f,  9.0f, 18.0f, 1, 1, 0, 5.5f, 94.0f, 98.0f,  5.0f, ZMASK_PUBLIC | ZMASK_GREEN);
    addEntry(0x4002u, 12.0f, 28.0f, 12.0f, 28.0f, 1, 2, 7, 6.8f, 91.0f, 93.0f,  6.5f, ZMASK_PUBLIC | ZMASK_RESIDENTIAL);
    addEntry(0x4003u, 14.0f, 32.0f, 10.0f, 24.0f, 2, 4, 1, 6.0f, 89.0f, 88.0f, 11.5f, ZMASK_PUBLIC);
    addEntry(0x4004u, 14.0f, 30.0f, 12.0f, 26.0f, 2, 5, 4, 9.0f, 87.0f, 82.0f, 12.0f, ZMASK_PUBLIC);
    addEntry(0x4005u, 16.0f, 38.0f, 14.0f, 32.0f, 1, 2, 6, 7.8f, 93.0f, 94.0f, 13.5f, ZMASK_PUBLIC | ZMASK_COMMERCIAL);
    // Taman, Ruang Terbuka & Industri Bersih
    addEntry(0x5001u,  5.0f, 14.0f,  5.0f, 14.0f, 1, 1, 0, 3.2f, 96.0f, 99.0f,  4.0f, ZMASK_GREEN | ZMASK_PUBLIC);
    addEntry(0x5002u, 12.0f, 34.0f, 10.0f, 28.0f, 1, 2, 5, 4.4f, 88.0f, 86.0f, 16.5f, ZMASK_COMMERCIAL | ZMASK_OFFICE);
    addEntry(0x5003u,  8.0f, 18.0f,  8.0f, 16.0f, 1, 3, 2, 5.1f, 86.0f, 87.0f,  9.5f, ZMASK_RESIDENTIAL | ZMASK_MIXED);
    addEntry(0x5004u, 10.0f, 22.0f,  8.0f, 18.0f, 2, 5, 1, 6.5f, 85.0f, 84.0f, 10.0f, ZMASK_COMMERCIAL | ZMASK_MIXED);
    addEntry(0x5005u,  6.0f, 12.0f,  6.0f, 12.0f, 1, 1, 4, 3.6f, 82.0f, 90.0f,  8.0f, ZMASK_ALL);
    return entryCount;
}

int32_t CatalogParametricKernel::matchCatalogForLot(
    float lotW, float lotD,
    uint32_t zoneBitMask,
    float maxKdbPct,
    float maxKlb,
    int32_t maxFloors,
    int32_t maxResults
) noexcept {
    if (entryCount == 0) loadCanonicalTemplates();
    outMatchCount = 0;

    const float availW = maxf(3.0f, lotW - 2.5f); // Respect side setbacks
    const float availD = maxf(3.0f, lotD - 4.5f); // Respect front GSB + rear setback
    const float lotArea = maxf(9.0f, lotW * lotD);
    const float maxFootprint = lotArea * clampf(maxKdbPct / 100.0f, 0.1f, 0.9f);
    const float maxGfa = lotArea * maxf(0.2f, maxKlb);
    const int32_t topLimit = maxi(1, mini(MAX_CATALOG_ENTRIES, maxResults));

    int32_t candIdx[MAX_CATALOG_ENTRIES];
    float candScore[MAX_CATALOG_ENTRIES];
    float candW[MAX_CATALOG_ENTRIES];
    float candD[MAX_CATALOG_ENTRIES];
    int32_t candFl[MAX_CATALOG_ENTRIES];
    float candCapex[MAX_CATALOG_ENTRIES];
    int32_t candN = 0;

    for (int32_t i = 0; i < entryCount; ++i) {
        if ((entryZoneMask[i] & zoneBitMask) == 0u) continue;
        if (entryMinW[i] > availW + 0.1f || entryMinD[i] > availD + 0.1f) continue;
        if (maxFloors > 0 && entryMinFloors[i] > maxFloors) continue;

        float recW = clampf(availW * 0.88f, entryMinW[i], entryMaxW[i]);
        float recD = clampf(availD * 0.88f, entryMinD[i], entryMaxD[i]);
        const float fp = recW * recD;
        if (fp > maxFootprint && fp > 1e-3f) {
            const float scale = sqrtf_fast(maxFootprint / fp);
            recW *= scale;
            recD *= scale;
            if (recW < entryMinW[i] * 0.90f || recD < entryMinD[i] * 0.90f) continue;
        }

        const float clippedFp = maxf(1.0f, recW * recD);
        const int32_t flByKlb = maxi(1, static_cast<int32_t>(floorf_fast(maxGfa / clippedFp)));
        const int32_t flCap = (maxFloors > 0) ? mini(maxFloors, flByKlb) : flByKlb;
        const int32_t recFl = maxi(entryMinFloors[i], mini(entryMaxFloors[i], flCap));
        if (maxFloors > 0 && recFl > maxFloors) continue;

        const float gfa = clippedFp * static_cast<float>(recFl);
        const float kdbFill = clampf((clippedFp / maxFootprint) * 100.0f, 0.0f, 100.0f);
        const float perf = (entryDaylightScore[i] * 0.35f + entryVentScore[i] * 0.35f + kdbFill * 0.30f);

        candIdx[candN] = i;
        candScore[candN] = perf;
        candW[candN] = recW;
        candD[candN] = recD;
        candFl[candN] = recFl;
        candCapex[candN] = gfa * entryCostPerM2[i];
        ++candN;
    }

    // Insertion sort descending by suitability score
    for (int32_t a = 1; a < candN; ++a) {
        const int32_t ki = candIdx[a];
        const float ks = candScore[a];
        const float kw = candW[a];
        const float kd = candD[a];
        const int32_t kfl = candFl[a];
        const float kc = candCapex[a];
        int32_t b = a - 1;
        while (b >= 0 && candScore[b] < ks) {
            candIdx[b + 1] = candIdx[b];
            candScore[b + 1] = candScore[b];
            candW[b + 1] = candW[b];
            candD[b + 1] = candD[b];
            candFl[b + 1] = candFl[b];
            candCapex[b + 1] = candCapex[b];
            --b;
        }
        candIdx[b + 1] = ki;
        candScore[b + 1] = ks;
        candW[b + 1] = kw;
        candD[b + 1] = kd;
        candFl[b + 1] = kfl;
        candCapex[b + 1] = kc;
    }

    const int32_t emitN = mini(candN, topLimit);
    for (int32_t i = 0; i < emitN; ++i) {
        outMatchIdx[i] = candIdx[i];
        outMatchScore[i] = candScore[i];
        outRecW[i] = candW[i];
        outRecD[i] = candD[i];
        outRecFloors[i] = candFl[i];
        outEstCapexIdrM[i] = candCapex[i];
    }
    outMatchCount = emitN;
    return emitN;
}

} // namespace arscity::buildings
