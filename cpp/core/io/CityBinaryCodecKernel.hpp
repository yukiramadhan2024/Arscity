#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::io {

constexpr int32_t MAX_BIN_BYTES = 262144;
constexpr int32_t MAX_BIN_NODES = 1024;
constexpr int32_t MAX_BIN_EDGES = 1024;
constexpr int32_t MAX_BIN_BUILDINGS = 1024;
constexpr int32_t MAX_BIN_LOTS = 512;
constexpr int32_t MAX_BIN_HEIGHTS = 65536; // up to 256x256 quantized RLE terrain cells

/**
 * Pure freestanding C++20 Binary City Snapshot Codec Kernel.
 * Encodes complete city state (environment, RLE-compressed 1cm-precision int16 heightfield,
 * road nodes/edges, building transforms/archetypes, and lot summaries) into a compact
 * little-endian binary stream protected by a trailing FNV-1a 32-bit integrity checksum.
 */
class CityBinaryCodecKernel {
public:
    // Serialized payload wire buffer
    uint8_t binData[MAX_BIN_BYTES];
    int32_t outByteCount = 0;

    // World & Environment Metadata
    float metaMapSize = 400.0f;
    int32_t metaGeoPreset = 0;
    int32_t metaAtmoPreset = 0;
    float metaHourWib = 12.0f;
    int32_t metaTerrainSegs = 64;

    // Input/Decoded quantized terrain heights (centimeters: h * 100.0f)
    int16_t terrainCm[MAX_BIN_HEIGHTS];
    int32_t terrainVertCount = 0;

    // Input/Decoded road nodes
    float nodeX[MAX_BIN_NODES], nodeY[MAX_BIN_NODES], nodeZ[MAX_BIN_NODES];
    int32_t nodeCount = 0;

    // Input/Decoded road edges
    int32_t edgeStartNode[MAX_BIN_EDGES], edgeEndNode[MAX_BIN_EDGES], edgeTypeCode[MAX_BIN_EDGES];
    int32_t edgeCount = 0;

    // Input/Decoded building records
    float bldX[MAX_BIN_BUILDINGS], bldY[MAX_BIN_BUILDINGS], bldZ[MAX_BIN_BUILDINGS];
    float bldYaw[MAX_BIN_BUILDINGS], bldW[MAX_BIN_BUILDINGS], bldD[MAX_BIN_BUILDINGS];
    int32_t bldFloors[MAX_BIN_BUILDINGS];
    uint32_t bldPresetHash[MAX_BIN_BUILDINGS];
    int32_t bldCount = 0;

    // Input/Decoded lot records
    float lotCx[MAX_BIN_LOTS], lotCz[MAX_BIN_LOTS], lotW[MAX_BIN_LOTS], lotD[MAX_BIN_LOTS];
    int32_t lotZoneCode[MAX_BIN_LOTS];
    int32_t lotCount = 0;

    uint32_t outChecksum = 0;

    constexpr CityBinaryCodecKernel() noexcept = default;

    void reset() noexcept;

    /**
     * Serializes all populated snapshot tables + RLE-compressed heightfield into `binData`.
     * Appends FNV-1a checksum and returns byte count.
     */
    int32_t encodeSnapshot() noexcept;

    /**
     * Validates ARSC header magic, version (6), exact FNV-1a checksum across `[0..byteLen-4)`,
     * and unpacks records back into typed views. Returns 1 on valid checksum, 0 on corruption.
     */
    int32_t decodeSnapshot(int32_t byteLen) noexcept;

private:
    static uint32_t computeFnv1a(const uint8_t* ptr, int32_t len) noexcept;
};

} // namespace arscity::io
