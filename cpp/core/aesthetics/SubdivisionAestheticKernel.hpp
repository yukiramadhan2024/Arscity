#pragma once

#include <stdint.h>
#include "core/math/MathTypes.hpp"

namespace arscity::aesthetics {

constexpr int32_t MAX_SUBDIV_PARCELS = 512;
constexpr int32_t MAX_CORRIDORS = 256;
constexpr int32_t MAX_ROW_FLOORS_POOL = 4096;
constexpr int32_t MAX_SETBACKS_POOL = 4096;

enum TopologyMode : int32_t {
    TOPO_GRID = 0,
    TOPO_CURVY = 1,
    TOPO_CUL_DE_SAC = 2,
    TOPO_SUPERBLOCK = 3,
};

enum CorridorStatusCode : int32_t {
    CORRIDOR_BAIK = 0,
    CORRIDOR_TERLALU_SEMPIT = 1,
    CORRIDOR_TERLALU_TERBUKA = 2,
};

/**
 * Pure C++20 District Parcel Subdivision & A1-A10 Street Corridor Aesthetic Kernel.
 * - Part 1: Generates live-preview urban parcel layouts across 4 topologies
 *   (grid, curvy, cul_de_sac with single 7.5m turnaround bulb, superblock with green courtyard)
 *   enforcing anti-monotony floor rhythm (delta <= 1) and uniform GSB setbacks (<= 0.5m dev).
 * - Part 2: Batch-evaluates Allan Jacobs / Jan Gehl / Permen PUPR street corridor aesthetic
 *   scores with exact numerical parity against StreetAnalyzer.ts.
 */
class SubdivisionAestheticKernel {
public:
    // Part 1: Subdivision parcel outputs
    float parcelCx[MAX_SUBDIV_PARCELS];
    float parcelCz[MAX_SUBDIV_PARCELS];
    float parcelWidth[MAX_SUBDIV_PARCELS];
    float parcelDepth[MAX_SUBDIV_PARCELS];
    float parcelRotY[MAX_SUBDIV_PARCELS];
    float parcelGsbM[MAX_SUBDIV_PARCELS];
    float parcelAreaM2[MAX_SUBDIV_PARCELS];
    int32_t parcelFloors[MAX_SUBDIV_PARCELS];
    int32_t parcelZoneCode[MAX_SUBDIV_PARCELS]; // 0=res, 1=comm, 2=mixed, 3=green_courtyard
    int32_t parcelCount = 0;

    // Part 2: Batch A1-A10 Street Corridor Inputs
    float corAvgHeightM[MAX_CORRIDORS];
    float corStreetWidthM[MAX_CORRIDORS];
    int32_t corHasTrees[MAX_CORRIDORS];
    int32_t corZoneType[MAX_CORRIDORS]; // 0=res, 1=comm, 2=mixed
    float corBuildingFrontageM[MAX_CORRIDORS]; // < 0 means omitted -> default 80%
    float corLotFrontageM[MAX_CORRIDORS];
    int32_t corIdenticalCount[MAX_CORRIDORS];
    int32_t corAreIdentical[MAX_CORRIDORS];
    int32_t corFloorsOffset[MAX_CORRIDORS];
    int32_t corFloorsLen[MAX_CORRIDORS];
    int32_t corSetbacksOffset[MAX_CORRIDORS];
    int32_t corSetbacksLen[MAX_CORRIDORS];
    int32_t rowFloorsPool[MAX_ROW_FLOORS_POOL];
    float setbacksPool[MAX_SETBACKS_POOL];
    int32_t corridorCount = 0;
    int32_t rowFloorsPoolLen = 0;
    int32_t setbacksPoolLen = 0;

    // Part 2: Outputs
    float outHwRatio[MAX_CORRIDORS];
    int32_t outStatusCode[MAX_CORRIDORS]; // 0=baik, 1=terlalu sempit, 2=terlalu terbuka
    float outWallContinuity[MAX_CORRIDORS];
    int32_t outHeightVarScore[MAX_CORRIDORS];
    int32_t outSetbackScore[MAX_CORRIDORS];
    int32_t outOverallScore[MAX_CORRIDORS];
    int32_t outWarningMask[MAX_CORRIDORS]; // bit0=narrow, bit1=open, bit2=lowCommWall, bit3=monotonyOrJump

    constexpr SubdivisionAestheticKernel() noexcept = default;

    int32_t generateDistrictParcels(
        float originX,
        float originZ,
        float blockWidthM,
        float blockDepthM,
        float rotationY,
        int32_t topologyType,
        float lotWidthM,
        float lotDepthM,
        float roadWidthM,
        float baseGsbM,
        int32_t baseFloors,
        int32_t maxFloors,
        int32_t zoneCode,
        uint32_t seed
    ) noexcept;

    void resetCorridors() noexcept;
    int32_t addCorridor(
        float avgHeightM,
        float streetWidthM,
        int32_t hasTrees,
        int32_t zoneType,
        float buildingFrontageM,
        float lotFrontageM,
        int32_t identicalCount,
        int32_t areIdentical
    ) noexcept;
    int32_t appendCorridorRowFloor(int32_t corridorIdx, int32_t floors) noexcept;
    int32_t appendCorridorSetback(int32_t corridorIdx, float setbackM) noexcept;
    int32_t evaluateCorridorsBatch() noexcept;

private:
    void pushLocalParcel(
        float originX, float originZ, float cosR, float sinR, float blockRotY,
        float lx, float lz, float w, float d, float localRot,
        float gsbM, int32_t floors, int32_t zoneCode
    ) noexcept;

    static int32_t nextRhythmFloors(
        int32_t index, int32_t prevFloors, int32_t sameRunLen,
        int32_t minF, int32_t maxF, uint32_t seed
    ) noexcept;
};

} // namespace arscity::aesthetics
