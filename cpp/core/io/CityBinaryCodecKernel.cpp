#include "core/io/CityBinaryCodecKernel.hpp"

namespace arscity::io {

using namespace arscity::math;

void CityBinaryCodecKernel::reset() noexcept {
    outByteCount = 0;
    metaMapSize = 400.0f;
    metaGeoPreset = 0;
    metaAtmoPreset = 0;
    metaHourWib = 12.0f;
    metaTerrainSegs = 64;
    terrainVertCount = 0;
    nodeCount = 0;
    edgeCount = 0;
    bldCount = 0;
    lotCount = 0;
    outChecksum = 0;
}

uint32_t CityBinaryCodecKernel::computeFnv1a(const uint8_t* ptr, int32_t len) noexcept {
    uint32_t h = 2166136261u;
    for (int32_t i = 0; i < len; ++i) {
        h ^= static_cast<uint32_t>(ptr[i]);
        h *= 16777619u;
    }
    return h;
}

namespace {

inline uint32_t floatToBits(float v) noexcept {
    union { float f; uint32_t u; } conv{v};
    return conv.u;
}

inline float bitsToFloat(uint32_t u) noexcept {
    union { uint32_t u; float f; } conv{u};
    return conv.f;
}

inline bool writeU8(uint8_t* dst, int32_t& pos, uint8_t v) noexcept {
    if (pos + 1 > MAX_BIN_BYTES) return false;
    dst[pos++] = v;
    return true;
}

inline bool writeI16(uint8_t* dst, int32_t& pos, int16_t v) noexcept {
    if (pos + 2 > MAX_BIN_BYTES) return false;
    const uint16_t u = static_cast<uint16_t>(v);
    dst[pos++] = static_cast<uint8_t>(u & 0xFFu);
    dst[pos++] = static_cast<uint8_t>((u >> 8) & 0xFFu);
    return true;
}

inline bool writeU16(uint8_t* dst, int32_t& pos, uint16_t v) noexcept {
    if (pos + 2 > MAX_BIN_BYTES) return false;
    dst[pos++] = static_cast<uint8_t>(v & 0xFFu);
    dst[pos++] = static_cast<uint8_t>((v >> 8) & 0xFFu);
    return true;
}

inline bool writeU32(uint8_t* dst, int32_t& pos, uint32_t v) noexcept {
    if (pos + 4 > MAX_BIN_BYTES) return false;
    dst[pos++] = static_cast<uint8_t>(v & 0xFFu);
    dst[pos++] = static_cast<uint8_t>((v >> 8) & 0xFFu);
    dst[pos++] = static_cast<uint8_t>((v >> 16) & 0xFFu);
    dst[pos++] = static_cast<uint8_t>((v >> 24) & 0xFFu);
    return true;
}

inline bool writeF32(uint8_t* dst, int32_t& pos, float v) noexcept {
    return writeU32(dst, pos, floatToBits(v));
}

inline bool readU8(const uint8_t* src, int32_t maxLen, int32_t& pos, uint8_t& out) noexcept {
    if (pos + 1 > maxLen) return false;
    out = src[pos++];
    return true;
}

inline bool readI16(const uint8_t* src, int32_t maxLen, int32_t& pos, int16_t& out) noexcept {
    if (pos + 2 > maxLen) return false;
    const uint16_t u = static_cast<uint16_t>(src[pos]) | (static_cast<uint16_t>(src[pos + 1]) << 8);
    out = static_cast<int16_t>(u);
    pos += 2;
    return true;
}

inline bool readU16(const uint8_t* src, int32_t maxLen, int32_t& pos, uint16_t& out) noexcept {
    if (pos + 2 > maxLen) return false;
    out = static_cast<uint16_t>(src[pos]) | (static_cast<uint16_t>(src[pos + 1]) << 8);
    pos += 2;
    return true;
}

inline bool readU32(const uint8_t* src, int32_t maxLen, int32_t& pos, uint32_t& out) noexcept {
    if (pos + 4 > maxLen) return false;
    out = static_cast<uint32_t>(src[pos]) |
          (static_cast<uint32_t>(src[pos + 1]) << 8) |
          (static_cast<uint32_t>(src[pos + 2]) << 16) |
          (static_cast<uint32_t>(src[pos + 3]) << 24);
    pos += 4;
    return true;
}

inline bool readF32(const uint8_t* src, int32_t maxLen, int32_t& pos, float& out) noexcept {
    uint32_t u = 0;
    if (!readU32(src, maxLen, pos, u)) return false;
    out = bitsToFloat(u);
    return true;
}

} // namespace

int32_t CityBinaryCodecKernel::encodeSnapshot() noexcept {
    int32_t pos = 0;
    const int32_t tv = maxi(0, mini(MAX_BIN_HEIGHTS, terrainVertCount));
    const int32_t nc = maxi(0, mini(MAX_BIN_NODES, nodeCount));
    const int32_t ec = maxi(0, mini(MAX_BIN_EDGES, edgeCount));
    const int32_t bc = maxi(0, mini(MAX_BIN_BUILDINGS, bldCount));
    const int32_t lc = maxi(0, mini(MAX_BIN_LOTS, lotCount));

    // Magic 'ARSC' + Version 6
    writeU8(binData, pos, 'A');
    writeU8(binData, pos, 'R');
    writeU8(binData, pos, 'S');
    writeU8(binData, pos, 'C');
    writeU32(binData, pos, 6u);

    // Header metadata
    writeF32(binData, pos, metaMapSize);
    writeU32(binData, pos, static_cast<uint32_t>(metaGeoPreset));
    writeU32(binData, pos, static_cast<uint32_t>(metaAtmoPreset));
    writeF32(binData, pos, metaHourWib);
    writeU32(binData, pos, static_cast<uint32_t>(metaTerrainSegs));

    // Record counts
    writeU32(binData, pos, static_cast<uint32_t>(tv));
    writeU32(binData, pos, static_cast<uint32_t>(nc));
    writeU32(binData, pos, static_cast<uint32_t>(ec));
    writeU32(binData, pos, static_cast<uint32_t>(bc));
    writeU32(binData, pos, static_cast<uint32_t>(lc));

    // RLE-compressed quantized int16 heightfield (runs of identical cm values)
    int32_t tIdx = 0;
    while (tIdx < tv && pos + 4 < MAX_BIN_BYTES) {
        const int16_t val = terrainCm[tIdx];
        uint16_t run = 1u;
        while ((tIdx + static_cast<int32_t>(run)) < tv &&
               terrainCm[tIdx + static_cast<int32_t>(run)] == val &&
               run < 65000u) {
            ++run;
        }
        writeU16(binData, pos, run);
        writeI16(binData, pos, val);
        tIdx += static_cast<int32_t>(run);
    }

    // Road nodes
    for (int32_t i = 0; i < nc; ++i) {
        if (!writeF32(binData, pos, nodeX[i]) ||
            !writeF32(binData, pos, nodeY[i]) ||
            !writeF32(binData, pos, nodeZ[i])) break;
    }

    // Road edges
    for (int32_t i = 0; i < ec; ++i) {
        if (!writeU32(binData, pos, static_cast<uint32_t>(edgeStartNode[i])) ||
            !writeU32(binData, pos, static_cast<uint32_t>(edgeEndNode[i])) ||
            !writeU32(binData, pos, static_cast<uint32_t>(edgeTypeCode[i]))) break;
    }

    // Building records
    for (int32_t i = 0; i < bc; ++i) {
        if (!writeF32(binData, pos, bldX[i]) ||
            !writeF32(binData, pos, bldY[i]) ||
            !writeF32(binData, pos, bldZ[i]) ||
            !writeF32(binData, pos, bldYaw[i]) ||
            !writeF32(binData, pos, bldW[i]) ||
            !writeF32(binData, pos, bldD[i]) ||
            !writeU32(binData, pos, static_cast<uint32_t>(bldFloors[i])) ||
            !writeU32(binData, pos, bldPresetHash[i])) break;
    }

    // Lot records
    for (int32_t i = 0; i < lc; ++i) {
        if (!writeF32(binData, pos, lotCx[i]) ||
            !writeF32(binData, pos, lotCz[i]) ||
            !writeF32(binData, pos, lotW[i]) ||
            !writeF32(binData, pos, lotD[i]) ||
            !writeU32(binData, pos, static_cast<uint32_t>(lotZoneCode[i]))) break;
    }

    const uint32_t crc = computeFnv1a(binData, pos);
    outChecksum = crc;
    writeU32(binData, pos, crc);
    outByteCount = pos;
    return pos;
}

int32_t CityBinaryCodecKernel::decodeSnapshot(int32_t byteLen) noexcept {
    if (byteLen < 52 || byteLen > MAX_BIN_BYTES) return 0;

    // Validate trailing FNV-1a 32-bit integrity checksum
    const int32_t payloadLen = byteLen - 4;
    uint32_t storedCrc = 0;
    int32_t crcPos = payloadLen;
    if (!readU32(binData, byteLen, crcPos, storedCrc)) return 0;
    const uint32_t actualCrc = computeFnv1a(binData, payloadLen);
    if (storedCrc != actualCrc) return 0;
    outChecksum = actualCrc;

    int32_t pos = 0;
    uint8_t m0 = 0, m1 = 0, m2 = 0, m3 = 0;
    uint32_t ver = 0;
    if (!readU8(binData, payloadLen, pos, m0) ||
        !readU8(binData, payloadLen, pos, m1) ||
        !readU8(binData, payloadLen, pos, m2) ||
        !readU8(binData, payloadLen, pos, m3) ||
        !readU32(binData, payloadLen, pos, ver)) {
        return 0;
    }
    if (m0 != 'A' || m1 != 'R' || m2 != 'S' || m3 != 'C' || ver != 6u) return 0;

    uint32_t geoU = 0, atmoU = 0, segsU = 0;
    if (!readF32(binData, payloadLen, pos, metaMapSize) ||
        !readU32(binData, payloadLen, pos, geoU) ||
        !readU32(binData, payloadLen, pos, atmoU) ||
        !readF32(binData, payloadLen, pos, metaHourWib) ||
        !readU32(binData, payloadLen, pos, segsU)) {
        return 0;
    }
    metaGeoPreset = static_cast<int32_t>(geoU);
    metaAtmoPreset = static_cast<int32_t>(atmoU);
    metaTerrainSegs = static_cast<int32_t>(segsU);

    uint32_t tvU = 0, ncU = 0, ecU = 0, bcU = 0, lcU = 0;
    if (!readU32(binData, payloadLen, pos, tvU) ||
        !readU32(binData, payloadLen, pos, ncU) ||
        !readU32(binData, payloadLen, pos, ecU) ||
        !readU32(binData, payloadLen, pos, bcU) ||
        !readU32(binData, payloadLen, pos, lcU)) {
        return 0;
    }

    const int32_t tv = static_cast<int32_t>(tvU);
    const int32_t nc = static_cast<int32_t>(ncU);
    const int32_t ec = static_cast<int32_t>(ecU);
    const int32_t bc = static_cast<int32_t>(bcU);
    const int32_t lc = static_cast<int32_t>(lcU);
    if (tv > MAX_BIN_HEIGHTS || nc > MAX_BIN_NODES || ec > MAX_BIN_EDGES ||
        bc > MAX_BIN_BUILDINGS || lc > MAX_BIN_LOTS) {
        return 0;
    }

    // Decode RLE terrain heights
    terrainVertCount = 0;
    while (terrainVertCount < tv) {
        uint16_t run = 0;
        int16_t val = 0;
        if (!readU16(binData, payloadLen, pos, run) || !readI16(binData, payloadLen, pos, val)) return 0;
        for (uint16_t r = 0; r < run && terrainVertCount < tv; ++r) {
            terrainCm[terrainVertCount++] = val;
        }
    }

    // Decode road nodes
    nodeCount = nc;
    for (int32_t i = 0; i < nc; ++i) {
        if (!readF32(binData, payloadLen, pos, nodeX[i]) ||
            !readF32(binData, payloadLen, pos, nodeY[i]) ||
            !readF32(binData, payloadLen, pos, nodeZ[i])) return 0;
    }

    // Decode road edges
    edgeCount = ec;
    for (int32_t i = 0; i < ec; ++i) {
        uint32_t s = 0, e = 0, t = 0;
        if (!readU32(binData, payloadLen, pos, s) ||
            !readU32(binData, payloadLen, pos, e) ||
            !readU32(binData, payloadLen, pos, t)) return 0;
        edgeStartNode[i] = static_cast<int32_t>(s);
        edgeEndNode[i] = static_cast<int32_t>(e);
        edgeTypeCode[i] = static_cast<int32_t>(t);
    }

    // Decode buildings
    bldCount = bc;
    for (int32_t i = 0; i < bc; ++i) {
        uint32_t flU = 0;
        if (!readF32(binData, payloadLen, pos, bldX[i]) ||
            !readF32(binData, payloadLen, pos, bldY[i]) ||
            !readF32(binData, payloadLen, pos, bldZ[i]) ||
            !readF32(binData, payloadLen, pos, bldYaw[i]) ||
            !readF32(binData, payloadLen, pos, bldW[i]) ||
            !readF32(binData, payloadLen, pos, bldD[i]) ||
            !readU32(binData, payloadLen, pos, flU) ||
            !readU32(binData, payloadLen, pos, bldPresetHash[i])) return 0;
        bldFloors[i] = static_cast<int32_t>(flU);
    }

    // Decode lots
    lotCount = lc;
    for (int32_t i = 0; i < lc; ++i) {
        uint32_t zcU = 0;
        if (!readF32(binData, payloadLen, pos, lotCx[i]) ||
            !readF32(binData, payloadLen, pos, lotCz[i]) ||
            !readF32(binData, payloadLen, pos, lotW[i]) ||
            !readF32(binData, payloadLen, pos, lotD[i]) ||
            !readU32(binData, payloadLen, pos, zcU)) return 0;
        lotZoneCode[i] = static_cast<int32_t>(zcU);
    }

    outByteCount = byteLen;
    return 1;
}

} // namespace arscity::io
