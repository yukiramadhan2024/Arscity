#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::spatial {

/**
 * Zero-allocation O(1) Flat 2D Spatial Hash Grid (SoA Arena).
 * Replaces O(N^2) neighborhood scans across up to 1,024 active vehicles, pedestrians,
 * or road segments with constant-time bucket traversal and zero heap allocations per frame.
 */
template <int32_t MAX_ENTRIES = 1024, int32_t TABLE_SIZE = 2048>
class SpatialHashGrid {
    static_assert((TABLE_SIZE & (TABLE_SIZE - 1)) == 0, "TABLE_SIZE must be a power of 2");

public:
    static constexpr int32_t INVALID_IDX = -1;
    static constexpr int32_t TABLE_MASK = TABLE_SIZE - 1;

    float cellSize = 10.0f;
    float invCellSize = 0.1f;

    int32_t cellHead[TABLE_SIZE];
    int32_t entryNext[MAX_ENTRIES];
    int32_t entryId[MAX_ENTRIES];
    int32_t entryCx[MAX_ENTRIES];
    int32_t entryCz[MAX_ENTRIES];
    float entryX[MAX_ENTRIES];
    float entryZ[MAX_ENTRIES];
    int32_t entryCount = 0;

    constexpr SpatialHashGrid() noexcept = default;

    inline void clear(float newCellSize = 10.0f) noexcept {
        cellSize = newCellSize > 0.5f ? newCellSize : 0.5f;
        invCellSize = 1.0f / cellSize;
        entryCount = 0;
        for (int32_t i = 0; i < TABLE_SIZE; ++i) {
            cellHead[i] = INVALID_IDX;
        }
    }

    static inline uint32_t hashCell(int32_t cx, int32_t cz) noexcept {
        const uint32_t hx = static_cast<uint32_t>(cx) * 73856093u;
        const uint32_t hz = static_cast<uint32_t>(cz) * 19349663u;
        return (hx ^ hz) & static_cast<uint32_t>(TABLE_MASK);
    }

    inline bool insert(int32_t payloadIndex, float x, float z) noexcept {
        if (entryCount >= MAX_ENTRIES) return false;
        const int32_t cx = static_cast<int32_t>(math::floorf_fast(x * invCellSize));
        const int32_t cz = static_cast<int32_t>(math::floorf_fast(z * invCellSize));
        const uint32_t bucket = hashCell(cx, cz);

        const int32_t slot = entryCount++;
        entryId[slot] = payloadIndex;
        entryCx[slot] = cx;
        entryCz[slot] = cz;
        entryX[slot] = x;
        entryZ[slot] = z;
        entryNext[slot] = cellHead[bucket];
        cellHead[bucket] = slot;
        return true;
    }

    /**
     * Visits every entry whose cell overlaps the 2D circle (x, z, radius), strictly at most once
     * (immune to hash-bucket collisions via exact `(entryCx, entryCz)` cell verification).
     */
    template <typename Fn>
    inline void queryRadius(float x, float z, float radius, Fn&& visitor) const noexcept {
        const int32_t minCx = static_cast<int32_t>(math::floorf_fast((x - radius) * invCellSize));
        const int32_t maxCx = static_cast<int32_t>(math::floorf_fast((x + radius) * invCellSize));
        const int32_t minCz = static_cast<int32_t>(math::floorf_fast((z - radius) * invCellSize));
        const int32_t maxCz = static_cast<int32_t>(math::floorf_fast((z + radius) * invCellSize));
        const float rSq = radius * radius;

        for (int32_t cz = minCz; cz <= maxCz; ++cz) {
            for (int32_t cx = minCx; cx <= maxCx; ++cx) {
                int32_t slot = cellHead[hashCell(cx, cz)];
                while (slot != INVALID_IDX) {
                    if (entryCx[slot] == cx && entryCz[slot] == cz) {
                        const float dx = entryX[slot] - x;
                        const float dz = entryZ[slot] - z;
                        if (dx * dx + dz * dz <= rSq) {
                            if (!visitor(entryId[slot])) return;
                        }
                    }
                    slot = entryNext[slot];
                }
            }
        }
    }
};

} // namespace arscity::spatial
