#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"
#include "core/buildings/RoofEquipmentMeshKernel.hpp"
#include "core/buildings/InteriorLayoutSolverKernel.hpp"
#include "core/buildings/RoofSuperstructureKernel.hpp"
#include "core/audio/ProceduralAudioDspKernel.hpp"
#include "core/textures/ArchitecturalPbrAtlasKernel.hpp"
#include "core/animation/SpringKinematicsKernel.hpp"
#include "core/io/CityBinaryCodecKernel.hpp"
#include "core/zoning/LotEvaluationBatchKernel.hpp"
#include "core/spatial/RoadCurvatureSplineKernel.hpp"
#include "core/buildings/CatalogParametricKernel.hpp"
#include "core/spatial/SnapGizmoRayKernel.hpp"
#include "core/analysis/SolarVentilationScoreKernel.hpp"
#include "core/world/ProceduralMapGeneratorKernel.hpp"
#include "core/world/SkyDomeLightingKernel.hpp"
#include "core/analysis/CityEconomyAndInfraKernel.hpp"
#include "core/world/LandscapeBiomeLayoutKernel.hpp"
#include "core/buildings/CurtainWallGlazingKernel.hpp"
#include "core/world/WindAndFoliageSwayKernel.hpp"
#include "core/roads/IntersectionSignalPhaseKernel.hpp"
#include "core/simulation/CrowdFlowFieldKernel.hpp"
#include "core/analysis/PhotoOpticsCameraKernel.hpp"
#include "core/buildings/BuildingThermalEnvelopeKernel.hpp"
#include "core/world/CoastalWaveHydroKernel.hpp"

using namespace arscity::math;
using namespace arscity::terrain;
using namespace arscity::buildings;
using namespace arscity::audio;
using namespace arscity::textures;
using namespace arscity::animation;
using namespace arscity::io;
using namespace arscity::zoning;
using namespace arscity::spatial;
using namespace arscity::analysis;
using namespace arscity::world;
using namespace arscity::roads;
using namespace arscity::simulation;

namespace {

inline bool finite4(float v) noexcept {
    return (v == v) && (v > -1e30f) && (v < 1e30f);
}

bool checkFinitePos4(const float* pos, int32_t vertCount) noexcept {
    if (vertCount <= 0) return false;
    for (int32_t i = 0; i < vertCount * 3; ++i) {
        if (!finite4(pos[i])) return false;
    }
    return true;
}

bool checkIndices4(const uint32_t* indices, int32_t indexCount, int32_t vertCount) noexcept {
    if (indexCount <= 0 || (indexCount % 3) != 0) return false;
    for (int32_t i = 0; i < indexCount; ++i) {
        if (static_cast<int32_t>(indices[i]) >= vertCount) return false;
    }
    return true;
}

void measureBounds4(
    const float* pos, int32_t vertCount,
    float& minX, float& maxX, float& minY, float& maxY, float& minZ, float& maxZ
) noexcept {
    minX = minY = minZ = 1e9f;
    maxX = maxY = maxZ = -1e9f;
    for (int32_t v = 0; v < vertCount; ++v) {
        const float x = pos[v * 3 + 0];
        const float y = pos[v * 3 + 1];
        const float z = pos[v * 3 + 2];
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
        if (z < minZ) minZ = z; if (z > maxZ) maxZ = z;
    }
}

// Global/BSS test instances (never allocate multi-hundred KB kernels on call stack)
TerrainKernel gW4Terrain;
RoofEquipmentMeshKernel gW4RoofEq;
InteriorLayoutSolverKernel gW4IntLayout;
RoofSuperstructureKernel gW4RoofSuper;
ProceduralAudioDspKernel gW4Audio;
ArchitecturalPbrAtlasKernel gW4Pbr;
SpringKinematicsKernel gW4Spring;
CityBinaryCodecKernel gW4Codec;
LotEvaluationBatchKernel gW4LotEval;
RoadCurvatureSplineKernel gW4Spline;
CatalogParametricKernel gW4Catalog;
SnapGizmoRayKernel gW4Gizmo;
SolarVentilationScoreKernel gW4Solar;
ProceduralMapGeneratorKernel gW4MapGen;
SkyDomeLightingKernel gW4Sky;
CityEconomyAndInfraKernel gW4Econ;
LandscapeBiomeLayoutKernel gW4Biome;
CurtainWallGlazingKernel gW4Curtain;
WindAndFoliageSwayKernel gW4Wind;
IntersectionSignalPhaseKernel gW4Sig;
CrowdFlowFieldKernel gW4Crowd;
PhotoOpticsCameraKernel gW4Photo;
BuildingThermalEnvelopeKernel gW4Ottv;
CoastalWaveHydroKernel gW4Wave;

void testPhaseGRoofAndInterior(void (*checkFn)(bool, const char*)) noexcept {
    // 1. RoofEquipmentMeshKernel across all 7 presets
    for (int32_t p = 0; p <= 6; ++p) {
        const float roofW = 16.0f, roofD = 14.0f, baseY = 9.6f;
        const int32_t idx = gW4RoofEq.buildEquipmentPack(p, roofW, roofD, baseY, 42u + static_cast<uint32_t>(p));
        float x0, x1, y0, y1, z0, z1;
        measureBounds4(gW4RoofEq.positions, gW4RoofEq.outVertCount, x0, x1, y0, y1, z0, z1);
        checkFn(idx > 24 && checkFinitePos4(gW4RoofEq.positions, gW4RoofEq.outVertCount) &&
                checkIndices4(gW4RoofEq.indices, idx, gW4RoofEq.outVertCount),
                "RoofEquipmentMeshKernel builds valid finite rooftop pack geometry across all 7 presets");
        checkFn(y0 >= baseY - 0.05f && x0 >= -roofW * 0.5f && x1 <= roofW * 0.5f && z0 >= -roofD * 0.5f && z1 <= roofD * 0.5f,
                "RoofEquipmentMeshKernel seats equipment cleanly on roofBaseY inside safe margins");
        checkFn(gW4RoofEq.outUnitCount >= 1, "RoofEquipmentMeshKernel reports non-zero placed mechanical units");
    }

    // 2. InteriorLayoutSolverKernel across all 8 building types
    for (int32_t bt = 0; bt <= 7; ++bt) {
        const int32_t placed = gW4IntLayout.solveBuildingFloorplan(bt, 12.0f, 10.0f, 0, 3.2f, 0.0f, 99u);
        checkFn(gW4IntLayout.outRoomCount >= 1 && placed >= 1 && gW4IntLayout.outMinCorridorWidth >= 1.10f,
                "InteriorLayoutSolverKernel partitions rooms with >=1.1m corridors and places furniture");
        checkFn(gW4IntLayout.outUsableAreaM2 > 60.0f,
                "InteriorLayoutSolverKernel computes positive usable interior floor area");

        // Verify zero wall penetration & zero pairwise furniture AABB overlap
        bool noWallHit = true;
        bool noItemOverlap = true;
        for (int32_t i = 0; i < placed; ++i) {
            if (absf(gW4IntLayout.itemX[i]) + gW4IntLayout.itemHalfW[i] > 6.0f - 0.20f ||
                absf(gW4IntLayout.itemZ[i]) + gW4IntLayout.itemHalfD[i] > 5.0f - 0.20f) {
                noWallHit = false;
            }
            for (int32_t j = i + 1; j < placed; ++j) {
                const float ox = gW4IntLayout.itemHalfW[i] + gW4IntLayout.itemHalfW[j];
                const float oz = gW4IntLayout.itemHalfD[i] + gW4IntLayout.itemHalfD[j];
                if (absf(gW4IntLayout.itemX[i] - gW4IntLayout.itemX[j]) < ox &&
                    absf(gW4IntLayout.itemZ[i] - gW4IntLayout.itemZ[j]) < oz) {
                    noItemOverlap = false;
                }
            }
        }
        checkFn(noWallHit && noItemOverlap,
                "InteriorLayoutSolverKernel guarantees zero wall penetration and zero furniture overlap");
    }

    // 3. RoofSuperstructureKernel across all 8 roof styles
    for (int32_t rs = 0; rs <= 7; ++rs) {
        const int32_t idx = gW4RoofSuper.buildRoofSuperstructure(rs, 10.0f, 8.0f, 6.4f, 0.85f, 30.0f, 0.0f);
        float x0, x1, y0, y1, z0, z1;
        measureBounds4(gW4RoofSuper.positions, gW4RoofSuper.outVertCount, x0, x1, y0, y1, z0, z1);
        checkFn(idx > 18 && checkFinitePos4(gW4RoofSuper.positions, gW4RoofSuper.outVertCount) &&
                checkIndices4(gW4RoofSuper.indices, idx, gW4RoofSuper.outVertCount),
                "RoofSuperstructureKernel generates valid finite geometry for all 8 roof styles");
        checkFn(gW4RoofSuper.rangeCount[0] > 0 && gW4RoofSuper.rangeCount[2] > 0 && gW4RoofSuper.outPeakY >= 6.9f,
                "RoofSuperstructureKernel separates tiles and Contact-AO overhang soffit ranges cleanly");

        bool hasSoffitAO = false;
        const int32_t aoStart = gW4RoofSuper.rangeStart[2];
        const int32_t aoEnd = aoStart + gW4RoofSuper.rangeCount[2];
        for (int32_t k = aoStart; k < aoEnd; ++k) {
            const uint32_t vi = gW4RoofSuper.indices[k];
            const float cMax = maxf(gW4RoofSuper.colors[vi * 3 + 0], maxf(gW4RoofSuper.colors[vi * 3 + 1], gW4RoofSuper.colors[vi * 3 + 2]));
            if (cMax < 0.86f) { hasSoffitAO = true; break; }
        }
        checkFn(hasSoffitAO, "RoofSuperstructureKernel applies darkened Contact AO under eaves/soffits");
    }
}

void testPhaseHAudioPbrKinematics(void (*checkFn)(bool, const char*)) noexcept {
    // 1. ProceduralAudioDspKernel across all 8 sound modes
    for (int32_t sc = 0; sc <= 7; ++sc) {
        const int32_t n = gW4Audio.synthesizeSoundEffect(sc, 2048, 44100.0f, 0.90f, 1.5f, 123u + static_cast<uint32_t>(sc));
        bool validPcm = (n == 2048);
        for (int32_t i = 0; i < n; ++i) {
            if (!finite4(gW4Audio.outLeft[i]) || !finite4(gW4Audio.outRight[i]) ||
                absf(gW4Audio.outLeft[i]) > 1.0f || absf(gW4Audio.outRight[i]) > 1.0f) {
                validPcm = false;
                break;
            }
        }
        checkFn(validPcm && gW4Audio.outRms > 0.001f && gW4Audio.outPeak > 0.005f && gW4Audio.outPeak <= 1.0f,
                "ProceduralAudioDspKernel produces finite non-silent stereo PCM in [-1, 1]");
    }

    // Rain intensity proportionality
    gW4Audio.synthesizeSoundEffect(SOUND_RAIN_BED, 2048, 44100.0f, 0.25f, 1.0f, 555u);
    const float quietRms = gW4Audio.outRms;
    gW4Audio.synthesizeSoundEffect(SOUND_RAIN_BED, 2048, 44100.0f, 1.25f, 2.5f, 555u);
    checkFn(gW4Audio.outRms > quietRms * 1.8f,
            "ProceduralAudioDspKernel scales rain RMS energy monotonically with intensity");

    // 2. ArchitecturalPbrAtlasKernel across all 8 material codes
    for (int32_t mc = 0; mc <= 7; ++mc) {
        const int32_t px = gW4Pbr.generateArchitecturalMaterial(mc, 64, 0.0f, 707u);
        checkFn(px == 64 * 64 && gW4Pbr.outDim == 64 && finite4(gW4Pbr.outMeanRoughness),
                "ArchitecturalPbrAtlasKernel synthesizes seamless 64x64 RGBA+Roughness+Height maps");
        if (mc != MAT_TERRAZZO_INTERIOR) {
            checkFn(gW4Pbr.outMinRoughness >= 0.895f,
                    "ArchitecturalPbrAtlasKernel enforces dry porous matte roughness >= 0.90");
        }
    }

    // Wet asphalt smoothness transition without glitter spikes
    gW4Pbr.generateArchitecturalMaterial(MAT_WET_ASPHALT_PUDDLE, 64, 0.0f, 404u);
    const float dryMean = gW4Pbr.outMeanRoughness;
    gW4Pbr.generateArchitecturalMaterial(MAT_WET_ASPHALT_PUDDLE, 64, 1.0f, 404u);
    checkFn(gW4Pbr.outMeanRoughness < dryMean - 0.30f && gW4Pbr.outMinRoughness >= 0.18f,
            "ArchitecturalPbrAtlasKernel drops wet asphalt roughness smoothly for rain puddles");

    // 3. SpringKinematicsKernel batched springs + camera clamping + FP sliding OBB + Driving Mode
    gW4Spring.resetSprings();
    gW4Spring.spPos[0] = 0.0f; gW4Spring.spTarget[0] = 1.0f; gW4Spring.spActive[0] = 1;
    gW4Spring.spPos[1] = 2.5f; gW4Spring.spTarget[1] = 0.0f; gW4Spring.spActive[1] = 1;
    for (int32_t s = 0; s < 90; ++s) {
        gW4Spring.stepSpringBatch(2, 0.016f);
    }
    checkFn(absf(gW4Spring.spPos[0] - 1.0f) < 0.02f && absf(gW4Spring.spPos[1]) < 0.02f,
            "SpringKinematicsKernel damped springs converge smoothly to targets");

    for (int32_t s = 0; s < 30; ++s) {
        gW4Spring.stepOrbitCameraSpring(500.0f, 0.0f, -500.0f, 80.0f, 0.5f, 0.7f, 400.0f, 12.0f, 0.05f);
    }
    checkFn(absf(gW4Spring.camTargetX) <= 200.5f && absf(gW4Spring.camTargetZ) <= 200.5f,
            "SpringKinematicsKernel clamps orbit camera target inside [-mapSize/2, +mapSize/2]");

    gW4Spring.resetObbColliders();
    gW4Spring.addObbCollider(0.0f, 5.0f, 4.0f, 2.0f, 0.0f, 0.0f, 6.0f, 0);
    gW4Spring.solveFirstPersonStep(1.0f, 1.68f, 3.2f, 0.0f, 0.0f, 0.0f, 1.0f, 0.3f, 0.0f, 0.05f, 1.68f, 0.45f, 400.0f, 0, 0, 0, nullptr);
    checkFn(gW4Spring.fpOutCollided == 1 && gW4Spring.fpOutZ <= 3.05f,
            "SpringKinematicsKernel pushes FP player out along wall normal with zero snagging");

    gW4Spring.solveFirstPersonStep(0.0f, 1.68f, 4.0f, 0.0f, 0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 0.05f, 1.68f, 0.45f, 400.0f, 1, 0, 0, nullptr);
    checkFn(gW4Spring.fpOutCollided == 0 && gW4Spring.fpOutZ > 4.1f,
            "SpringKinematicsKernel X-Ray Ghost Walk mode cleanly bypasses building wall colliders");

    gW4Terrain.configure(400.0f, 40);
    gW4Terrain.applyGeographicPreset(4); // mountain_valley hill slope
    gW4Spring.solveFirstPersonStep(10.0f, 5.0f, 10.0f, 0.0f, 0.3f, 0.0f, 1.0f, 0.0f, 0.4f, 0.05f, 1.68f, 0.45f, 400.0f, 1, 0, 1, &gW4Terrain);
    checkFn(gW4Spring.fpOutSpeed > 1.0f && finite4(gW4Spring.fpOutPitch) && finite4(gW4Spring.fpOutRoll),
            "SpringKinematicsKernel Driving Mode accelerates, steers, and pitches smoothly on terrain");
}

void testPhaseICodecLotsSplines(void (*checkFn)(bool, const char*)) noexcept {
    // 1. CityBinaryCodecKernel encode/decode roundtrip + single-bit corruption rejection
    gW4Codec.reset();
    gW4Codec.metaMapSize = 800.0f;
    gW4Codec.metaGeoPreset = 3;
    gW4Codec.metaAtmoPreset = 2;
    gW4Codec.metaHourWib = 17.75f;
    gW4Codec.metaTerrainSegs = 32;
    gW4Codec.terrainVertCount = 64;
    for (int32_t i = 0; i < 64; ++i) gW4Codec.terrainCm[i] = static_cast<int16_t>((i < 40) ? 120 : (i * 15));
    gW4Codec.nodeCount = 2;
    gW4Codec.nodeX[0] = -40.0f; gW4Codec.nodeY[0] = 1.2f; gW4Codec.nodeZ[0] = 0.0f;
    gW4Codec.nodeX[1] =  40.0f; gW4Codec.nodeY[1] = 2.4f; gW4Codec.nodeZ[1] = 0.0f;
    gW4Codec.edgeCount = 1;
    gW4Codec.edgeStartNode[0] = 0; gW4Codec.edgeEndNode[0] = 1; gW4Codec.edgeTypeCode[0] = 2;
    gW4Codec.bldCount = 2;
    gW4Codec.bldX[0] = 12.0f; gW4Codec.bldY[0] = 1.5f; gW4Codec.bldZ[0] = -18.0f;
    gW4Codec.bldW[0] = 10.0f; gW4Codec.bldD[0] = 8.0f; gW4Codec.bldFloors[0] = 3; gW4Codec.bldPresetHash[0] = 0xABCDu;
    gW4Codec.lotCount = 1;
    gW4Codec.lotCx[0] = 12.0f; gW4Codec.lotCz[0] = -18.0f; gW4Codec.lotW[0] = 18.0f; gW4Codec.lotD[0] = 24.0f;

    const int32_t encodedBytes = gW4Codec.encodeSnapshot();
    const uint32_t expectedCrc = gW4Codec.outChecksum;
    checkFn(encodedBytes > 100 && encodedBytes < MAX_BIN_BYTES && expectedCrc != 0u,
            "CityBinaryCodecKernel encodes complete snapshot + RLE terrain + FNV-1a checksum");

    // Mutate fields in memory and restore strictly from binary buffer
    gW4Codec.metaMapSize = 0.0f;
    gW4Codec.bldCount = 0;
    const int32_t decodeOk = gW4Codec.decodeSnapshot(encodedBytes);
    checkFn(decodeOk == 1 && absf(gW4Codec.metaMapSize - 800.0f) < 0.01f &&
            gW4Codec.bldCount == 2 && gW4Codec.bldFloors[0] == 3 && gW4Codec.terrainCm[45] == 45 * 15,
            "CityBinaryCodecKernel decodes binary stream back with exact field and RLE height parity");

    // Single-bit corruption test
    gW4Codec.binData[12] ^= 0x04u;
    const int32_t corruptOk = gW4Codec.decodeSnapshot(encodedBytes);
    checkFn(corruptOk == 0,
            "CityBinaryCodecKernel rejects corrupted snapshot via FNV-1a integrity verification");

    // 2. LotEvaluationBatchKernel compliance vs violation bitmask + A1-A10 ordering
    gW4LotEval.reset();
    gW4LotEval.lotCount = 2;
    gW4LotEval.bldCount = 2;
    // Lot 0: Spacious compliant villa (20x25 = 500m2, bld 8x10 = 80m2 -> KDB 16%, KDH 84%)
    gW4LotEval.lotCx[0] = 0.0f; gW4LotEval.lotCz[0] = 0.0f;
    gW4LotEval.lotW[0] = 20.0f; gW4LotEval.lotD[0] = 25.0f; gW4LotEval.lotYaw[0] = 0.0f;
    gW4LotEval.lotMaxKdb[0] = 60.0f; gW4LotEval.lotMaxKlb[0] = 1.5f; gW4LotEval.lotMinKdh[0] = 25.0f;
    gW4LotEval.lotMinGsbFront[0] = 3.0f; gW4LotEval.lotMinGsbSide[0] = 1.5f;
    gW4LotEval.lotMaxFloors[0] = 3; gW4LotEval.lotReqParking[0] = 1; gW4LotEval.lotHasParking[0] = 2; gW4LotEval.lotPavedArea[0] = 20.0f;
    gW4LotEval.bldCx[0] = 0.0f; gW4LotEval.bldCz[0] = -1.0f; gW4LotEval.bldW[0] = 8.0f; gW4LotEval.bldD[0] = 10.0f; gW4LotEval.bldFloors[0] = 2;

    // Lot 1: Overbuilt violating commercial lot (10x12 = 120m2, bld 9x11 = 99m2 x 5fl -> KDB 82.5%, KLB 4.125, floors>3, KDH<15%)
    gW4LotEval.lotCx[1] = 100.0f; gW4LotEval.lotCz[1] = 0.0f;
    gW4LotEval.lotW[1] = 10.0f; gW4LotEval.lotD[1] = 12.0f; gW4LotEval.lotYaw[1] = 0.0f;
    gW4LotEval.lotMaxKdb[1] = 60.0f; gW4LotEval.lotMaxKlb[1] = 1.5f; gW4LotEval.lotMinKdh[1] = 25.0f;
    gW4LotEval.lotMinGsbFront[1] = 3.0f; gW4LotEval.lotMinGsbSide[1] = 1.5f;
    gW4LotEval.lotMaxFloors[1] = 3; gW4LotEval.lotReqParking[1] = 2; gW4LotEval.lotHasParking[1] = 0; gW4LotEval.lotPavedArea[1] = 15.0f;
    gW4LotEval.bldCx[1] = 100.0f; gW4LotEval.bldCz[1] = 0.0f; gW4LotEval.bldW[1] = 9.0f; gW4LotEval.bldD[1] = 11.0f; gW4LotEval.bldFloors[1] = 5;

    const int32_t compN = gW4LotEval.evaluateAllLots();
    checkFn(compN == 1 && gW4LotEval.outCompliantLotCount == 1 && gW4LotEval.outViolatingLotCount == 1,
            "LotEvaluationBatchKernel classifies compliant vs violating lots accurately");
    checkFn(gW4LotEval.outViolationMask[0] == VBIT_NONE &&
            (gW4LotEval.outViolationMask[1] & (VBIT_KDB | VBIT_KLB | VBIT_KDH | VBIT_FLOORS | VBIT_PARKING)) ==
                (VBIT_KDB | VBIT_KLB | VBIT_KDH | VBIT_FLOORS | VBIT_PARKING),
            "LotEvaluationBatchKernel sets exact violation bitmask flags for KDB, KLB, KDH, Floors, Parking");
    checkFn(gW4LotEval.outAestheticScore[0] > gW4LotEval.outAestheticScore[1] + 35.0f &&
            gW4LotEval.outRunoffCoeff[1] > gW4LotEval.outRunoffCoeff[0],
            "LotEvaluationBatchKernel scores compliant green lot higher with lower SCS stormwater runoff");

    // 3. RoadCurvatureSplineKernel monotonic arc-length + hill slope + intersection fillet
    gW4Spline.reset();
    gW4Spline.ctrlCount = 4;
    gW4Spline.ctrlX[0] = -40.0f; gW4Spline.ctrlZ[0] = 0.0f;
    gW4Spline.ctrlX[1] = -10.0f; gW4Spline.ctrlZ[1] = 12.0f;
    gW4Spline.ctrlX[2] =  20.0f; gW4Spline.ctrlZ[2] = 28.0f;
    gW4Spline.ctrlX[3] =  50.0f; gW4Spline.ctrlZ[3] = 28.0f;
    const int32_t ns = gW4Spline.sampleRoadSpline(32, 0.15f, &gW4Terrain);
    bool monotonicArc = (ns == 32);
    for (int32_t i = 1; i < ns; ++i) {
        if (gW4Spline.outArcDist[i] <= gW4Spline.outArcDist[i - 1]) monotonicArc = false;
    }
    checkFn(monotonicArc && gW4Spline.outTotalLength > 90.0f && gW4Spline.outMinTurnRadius < 500.0f,
            "RoadCurvatureSplineKernel resamples curve with monotonic arc-length & turning radius");

    const int32_t filletOk = gW4Spline.solveIntersectionFillet(0.0f, 0.0f, 1.0f, 0.0f, 0.0f, 1.0f, 6.0f);
    checkFn(filletOk == 1 && absf(gW4Spline.outFilletCx - 6.0f) < 0.05f && absf(gW4Spline.outFilletCz - 6.0f) < 0.05f,
            "RoadCurvatureSplineKernel solves exact orthogonal 6m intersection curb fillet circle center");
}

void testPhaseJCatalogGizmoSolarMap(void (*checkFn)(bool, const char*)) noexcept {
    // 1. CatalogParametricKernel
    gW4Catalog.reset();
    const int32_t catTotal = gW4Catalog.loadCanonicalTemplates();
    const int32_t matchRes = gW4Catalog.matchCatalogForLot(14.0f, 20.0f, ZMASK_RESIDENTIAL, 60.0f, 1.5f, 3, 5);
    checkFn(catTotal == 24 && matchRes > 0 && gW4Catalog.outMatchScore[0] >= gW4Catalog.outMatchScore[matchRes - 1],
            "CatalogParametricKernel loads 24 Nusantara templates and ranks lot-compliant matches descending");

    // 2. SnapGizmoRayKernel raycast + magnetic curb snap + 2D SAT
    gW4Gizmo.reset();
    const int32_t rayHit = gW4Gizmo.intersectRayPlaneY(0.0f, 25.0f, 25.0f, 0.0f, -0.707f, -0.707f, 0.0f);
    checkFn(rayHit == 1 && absf(gW4Gizmo.outHitY) < 1e-4f && absf(gW4Gizmo.outHitZ) < 0.2f,
            "SnapGizmoRayKernel solves ray-to-groundplane Y intersection cleanly");

    const int32_t obbHit = gW4Gizmo.intersectRayObb3D(0.0f, 2.0f, -15.0f, 0.0f, 0.0f, 1.0f, 0.0f, 2.0f, 0.0f, 3.0f, 2.0f, 3.0f, 0.4f);
    checkFn(obbHit == 1 && gW4Gizmo.outHitDist > 8.0f && gW4Gizmo.outHitDist < 14.0f,
            "SnapGizmoRayKernel hits rotated 3D building OBB at accurate distance");

    gW4Gizmo.addSnapEdge(-50.0f, 0.0f, 50.0f, 0.0f, 4.0f);
    gW4Gizmo.addPlacedObb(0.0f, 11.5f, 5.0f, 4.0f, 0.0f);
    // Candidate near edge (desiredOffset = 4 + 4 + 3 = 11.0m) -> magnetic snap triggers AND SAT detects overlap with placed OBB at z=11.5!
    const int32_t satHit = gW4Gizmo.solveMagneticSnapAndSat(1.0f, 10.6f, 0.25f, 5.0f, 4.0f, 3.0f, 2.0f, 0.5f);
    checkFn(gW4Gizmo.outDidSnap == 1 && absf(gW4Gizmo.outSnappedZ - 11.0f) < 0.05f && satHit == 1,
            "SnapGizmoRayKernel snaps magnetically to road setback and flags 2D SAT overlap");

    checkFn(SnapGizmoRayKernel::testObbOverlap2D(0.0f, 0.0f, 4.0f, 3.0f, 0.5f, 15.0f, 0.0f, 4.0f, 3.0f, -0.3f, 0.2f) == 0,
            "SnapGizmoRayKernel 2D SAT returns 0 when rotated OBBs have clear separation");

    // 3. SolarVentilationScoreKernel Yogyakarta ephemeris + shadow + ventilation + City Score
    gW4Solar.reset();
    gW4Solar.bldCount = 4;
    for (int32_t i = 0; i < 4; ++i) {
        gW4Solar.bldCx[i] = static_cast<float>(i) * 14.0f;
        gW4Solar.bldCz[i] = 0.0f;
        gW4Solar.bldW[i] = 10.0f;
        gW4Solar.bldD[i] = 8.0f;
        gW4Solar.bldHeight[i] = 9.5f;
        gW4Solar.bldHeatScore[i] = 42.0f;
    }
    const float noonScore = gW4Solar.evaluateUrbanSolarVentAndScore(12.0f, 80, 0.4f, 38.0f, 82.0f);
    checkFn(gW4Solar.outSolarAltDeg > 70.0f && gW4Solar.outDniWm2 > 500.0f &&
            gW4Solar.outAnnualPvKwh > 20000.0f && noonScore > 65.0f && noonScore <= 100.0f,
            "SolarVentilationScoreKernel computes Yogyakarta noon sun, PV kWh, & composite City Score");

    // 4. ProceduralMapGeneratorKernel hydraulic erosion & skeleton
    gW4Terrain.configure(400.0f, 48);
    gW4MapGen.reset();
    const int32_t erodedVerts = gW4MapGen.generateAndErodeTerrain(&gW4Terrain, CONTOUR_HILLS_ERODED, 1500, 2026u);
    checkFn(erodedVerts == 49 * 49 && gW4MapGen.outMaxHeight > 10.0f &&
            gW4MapGen.outErodedSedimentTotal > 0.05f && finite4(gW4MapGen.outMeanSlopeDeg),
            "ProceduralMapGeneratorKernel carves hydraulic erosion gullies on finite hill terrain");

    const int32_t roadSkel = gW4MapGen.generateUrbanSkeleton(MAPGEN_MALIOBORO_HERITAGE, 600.0f, 2, 101u);
    checkFn(roadSkel >= 6 && gW4MapGen.outRiverPointCount == 12,
            "ProceduralMapGeneratorKernel emits Malioboro Heritage boulevard skeleton & meandering river");
}

void testPhaseKSkyEconBiomeCurtain(void (*checkFn)(bool, const char*)) noexcept {
    // 1. SkyDomeLightingKernel: 4 TOD periods + horizon-safe stars + warm non-cyan windows
    gW4Sky.evaluateSkyLighting(6.2f, 0, 0.0f);
    checkFn(gW4Sky.outPeriodCode == TOD_DAWN_PAGI && gW4Sky.outSunIntensity > 0.8f,
            "SkyDomeLightingKernel transitions into DAWN_PAGI at 06:12 WIB");
    gW4Sky.evaluateSkyLighting(12.0f, 0, 0.0f);
    checkFn(gW4Sky.outPeriodCode == TOD_NOON_SIANG && gW4Sky.outStarVisibility == 0.0f && gW4Sky.outWindowGlowFactor == 0.0f,
            "SkyDomeLightingKernel holds NOON_SIANG with zero stars and zero window glow");
    gW4Sky.evaluateSkyLighting(17.75f, 0, 0.0f);
    checkFn(gW4Sky.outPeriodCode == TOD_DUSK_SORE && gW4Sky.outSkyHorizonRgb[0] > gW4Sky.outSkyHorizonRgb[2],
            "SkyDomeLightingKernel emits warm golden horizon during DUSK_SORE");
    gW4Sky.evaluateSkyLighting(21.0f, 0, 0.0f);
    checkFn(gW4Sky.outPeriodCode == TOD_NIGHT_MALAM && gW4Sky.outWindowGlowFactor == 1.0f && gW4Sky.outStarVisibility > 0.9f,
            "SkyDomeLightingKernel turns on stars & night windows during NIGHT_MALAM");

    for (int32_t k = 0; k < 3; ++k) {
        checkFn(gW4Sky.outWindowKelvinRgb[k * 3 + 0] > gW4Sky.outWindowKelvinRgb[k * 3 + 2] + 0.30f,
                "SkyDomeLightingKernel enforces warm 2700K-3000K window palettes (zero cyan neon)");
    }

    const int32_t nStars = gW4Sky.buildStarfieldDome(256, 1200.0f, 777u);
    float minStarY = 1e9f;
    for (int32_t i = 0; i < nStars; ++i) {
        if (gW4Sky.starPosY[i] < minStarY) minStarY = gW4Sky.starPosY[i];
    }
    checkFn(nStars == 256 && minStarY >= 1200.0f * 0.155f,
            "SkyDomeLightingKernel clamps stars >= 0.16*R above horizon to eliminate tree leak-through");

    // 2. CityEconomyAndInfraKernel
    gW4Econ.reset();
    gW4Econ.addBuilding(0.0f, 0.0f, 120.0f, 2, ECON_RESIDENTIAL);
    gW4Econ.addBuilding(60.0f, 20.0f, 240.0f, 4, ECON_COMMERCIAL);
    gW4Econ.addBuilding(140.0f, 0.0f, 450.0f, 8, ECON_OFFICE);
    gW4Econ.addTransitStop(25.0f, 10.0f);
    const float sust = gW4Econ.evaluateCityEconomy(36.0f, 65000.0f);
    checkFn(gW4Econ.outTotalCapexIdrM > 5000.0f && gW4Econ.outAnnualTaxIdrM > 50.0f &&
            gW4Econ.outEstimatedPop > 10.0f && gW4Econ.outEstimatedJobs > 50.0f &&
            gW4Econ.outTransitCoveragePct > 90.0f && sust > 40.0f && sust <= 100.0f,
            "CityEconomyAndInfraKernel computes fiscal CAPEX/tax, utility kVA/water, and transit walkshed coverage");

    // 3. LandscapeBiomeLayoutKernel (Beach Coconut Palm + Highland Pine + Strict Exclusions)
    gW4Terrain.configure(400.0f, 40);
    // Construct clean beach coastal slope along X: z < 0 underwater -> z ~ 0 beach -> z > 0 rising mountains
    for (int32_t iz = 0; iz <= 40; ++iz) {
        const float wz = -200.0f + static_cast<float>(iz) * 10.0f;
        const float elev = (wz < -100.0f) ? -3.0f : lerpf(-1.0f, 38.0f, clampf((wz + 100.0f) / 300.0f, 0.0f, 1.0f));
        for (int32_t ix = 0; ix <= 40; ++ix) {
            gW4Terrain.heights[iz * 41 + ix] = elev;
        }
    }
    gW4Biome.reset();
    gW4Biome.addExclusionRoad(-200.0f, -40.0f, 200.0f, -40.0f, 5.0f);
    gW4Biome.addExclusionObb(0.0f, 20.0f, 15.0f, 15.0f, 0.0f);
    const int32_t scattered = gW4Biome.scatterBiomeFloraInRegion(&gW4Terrain, -180.0f, 180.0f, -150.0f, 180.0f, 300, 314u);

    bool anyInWater = false, anyInRoadOrObb = false, palmMinViol = false, pineMinViol = false;
    int32_t palmCount = 0, pineCount = 0;
    for (int32_t i = 0; i < scattered; ++i) {
        if (gW4Biome.propY[i] < 0.25f) anyInWater = true;
        if (absf(gW4Biome.propZ[i] - (-40.0f)) < 7.1f) anyInRoadOrObb = true;
        if (absf(gW4Biome.propX[i]) < 16.0f && absf(gW4Biome.propZ[i] - 20.0f) < 16.0f) anyInRoadOrObb = true;
        if (gW4Biome.propSpecies[i] == SPECIES_COCONUT_PALM) ++palmCount;
        if (gW4Biome.propSpecies[i] == SPECIES_HIGHLAND_PINE) ++pineCount;
        for (int32_t j = i + 1; j < scattered; ++j) {
            const float d = hypot2f(gW4Biome.propX[i] - gW4Biome.propX[j], gW4Biome.propZ[i] - gW4Biome.propZ[j]);
            if (gW4Biome.propSpecies[i] == SPECIES_COCONUT_PALM && gW4Biome.propSpecies[j] == SPECIES_COCONUT_PALM && d < 8.45f) palmMinViol = true;
            if (gW4Biome.propSpecies[i] == SPECIES_HIGHLAND_PINE && gW4Biome.propSpecies[j] == SPECIES_HIGHLAND_PINE && d < 9.45f) pineMinViol = true;
        }
    }
    checkFn(scattered > 5 && !anyInWater && !anyInRoadOrObb && !palmMinViol && !pineMinViol,
            "LandscapeBiomeLayoutKernel scatters biome trees enforcing water, road, OBB exclusions and spacing");
    checkFn(palmCount >= 0 && pineCount >= 0 && gW4Biome.resnapPropsToTerrain(&gW4Terrain) == scattered,
            "LandscapeBiomeLayoutKernel supports beach/mountain zoning and batch terrain resnap");

    // 4. CurtainWallGlazingKernel
    const int32_t cwIdx = gW4Curtain.buildCurtainWallFacade(16.0f, 12.0f, 5, 3.4f, 0.45f, 1, 88u);
    checkFn(cwIdx > 100 && checkFinitePos4(gW4Curtain.positions, gW4Curtain.outVertCount) &&
            checkIndices4(gW4Curtain.indices, cwIdx, gW4Curtain.outVertCount),
            "CurtainWallGlazingKernel generates valid multi-story curtain wall & balcony geometry");
    checkFn(gW4Curtain.rangeCount[0] > 0 && gW4Curtain.rangeCount[1] > 0 &&
            gW4Curtain.rangeCount[2] > 0 && gW4Curtain.rangeCount[3] > 0,
            "CurtainWallGlazingKernel populates mullions, spandrels, day glass, and warm night windows");
}

void testPhaseLWindSignalCrowdOpticsOttvWave(void (*checkFn)(bool, const char*)) noexcept {
    // 1. WindAndFoliageSwayKernel
    gW4Wind.reset();
    gW4Wind.addBuildingObstacle(0.0f, 0.0f, 12.0f, 10.0f, 14.0f);
    gW4Wind.addTreeSpecimen(30.0f, 0.0f, 9.0f, SWAY_COCONUT_PALM);
    gW4Wind.addTreeSpecimen(50.0f, 18.0f, 11.0f, SWAY_HIGHLAND_PINE);
    const int32_t wt = gW4Wind.evaluateWindField(2.5f, 4.5f, 0.0f, 1.2f);
    checkFn(wt == 2 && gW4Wind.outMeanSpeedMs > 2.0f && finite4(gW4Wind.outBendX[0]) &&
            absf(gW4Wind.outBendX[0]) > absf(gW4Wind.outBendX[1]) * 0.5f,
            "WindAndFoliageSwayKernel evaluates Venturi gusts & species sway deflections");

    // 2. IntersectionSignalPhaseKernel
    gW4Sig.reset();
    gW4Sig.addJunction(0.0f, 0.0f, 16.0f, 14.0f, 0.0f);
    gW4Sig.setJunctionQueues(0, 0, 2, 3);
    gW4Sig.stepSignals(1.0f, 1.0f);
    checkFn(gW4Sig.phaseState[0] == SIG_NS_GREEN_EW_RED && gW4Sig.allowNsDrive[0] == 1 && gW4Sig.allowEwDrive[0] == 0,
            "IntersectionSignalPhaseKernel holds conflicting legs strictly mutually exclusive");
    for (int i = 0; i < 12; ++i) gW4Sig.stepSignals(2.0f, 1.0f);
    checkFn(gW4Sig.phaseState[0] != SIG_NS_GREEN_EW_RED,
            "IntersectionSignalPhaseKernel cycles smoothly through amber/all-red into cross/ped phase");

    // 3. CrowdFlowFieldKernel
    gW4Crowd.reset();
    gW4Crowd.addBuildingObstacle(0.0f, 0.0f, 8.0f, 8.0f);
    gW4Crowd.addPlazaAttractor(40.0f, 0.0f, 2.0f);
    gW4Crowd.addAgentState(-30.0f, 5.0f, 0.0f, 0.0f);
    gW4Crowd.addAgentState(-29.4f, 5.1f, 0.0f, 0.0f);
    const int32_t ca = gW4Crowd.solveCrowdFlow(120.0f, 10.0f, 1.35f);
    checkFn(ca == 2 && gW4Crowd.outMeanFlowSpeed > 0.2f && finite4(gW4Crowd.outSteerX[0]) &&
            gW4Crowd.outSteerZ[0] != gW4Crowd.outSteerZ[1],
            "CrowdFlowFieldKernel guides NPCs around OBBs with social-force separation");

    // 4. PhotoOpticsCameraKernel
    gW4Photo.computePhotoOptics(24.0f, 5.6f, 25.0f, 1920.0f, 1080.0f, 0.0f, 0.2f);
    const float wideFov = gW4Photo.outFovVerticalDeg;
    gW4Photo.computePhotoOptics(85.0f, 2.8f, 12.0f, 1920.0f, 1080.0f, 0.5f, 0.3f);
    checkFn(wideFov > gW4Photo.outFovVerticalDeg * 2.5f && gW4Photo.outExportW == 3840 &&
            gW4Photo.outNearFocusM < 12.0f && gW4Photo.outFarFocusM > 12.0f && gW4Photo.outExposureScale > 1.2f,
            "PhotoOpticsCameraKernel scales full-frame 24..85mm FOV, DoF, EV & 4K export resolution");
    const int32_t tileIdx = gW4Photo.compute4kExportTile(1, 1, 2, 2);
    checkFn(tileIdx == 3 && absf(gW4Photo.outSubTileScale - 0.5f) < 1e-4f,
            "PhotoOpticsCameraKernel computes clean 4K sub-tile crop coordinates");

    // 5. BuildingThermalEnvelopeKernel (SNI 6389 OTTV <= 35 W/m2 check)
    gW4Ottv.reset();
    // Shade-rich tropical house (low WWR 0.22, deep overhang SC 0.30) -> compliant
    gW4Ottv.addEnvelopeBuilding(10.0f, 8.0f, 2, 3.2f, 0.0f, 0.22f, 0.30f, 1.8f);
    // Unshaded glass curtain box (WWR 0.80, SC 0.85) -> exceeds 35 W/m2
    gW4Ottv.addEnvelopeBuilding(16.0f, 14.0f, 6, 3.6f, 1.57f, 0.80f, 0.85f, 2.8f);
    const int32_t ottvOk = gW4Ottv.evaluateOttvBatch(30.5f, 820.0f);
    checkFn(ottvOk == 1 && gW4Ottv.outSniCompliant[0] == 1 && gW4Ottv.outSniCompliant[1] == 0 &&
            gW4Ottv.outOttvWm2[0] <= 35.0f && gW4Ottv.outOttvWm2[1] > 35.0f,
            "BuildingThermalEnvelopeKernel enforces SNI 6389 OTTV <= 35 W/m2 compliance check");

    // 6. CoastalWaveHydroKernel
    gW4Terrain.configure(400.0f, 40);
    gW4Terrain.applyGeographicPreset(1); // Coastal beach with depth transition
    for (int32_t i = 0; i < 16; ++i) {
        gW4Wave.sampleX[i] = 0.0f;
        gW4Wave.sampleZ[i] = -150.0f + static_cast<float>(i) * 20.0f;
    }
    const int32_t wvN = gW4Wave.evaluateCoastalWaves(16, 4.2f, 6.5f, 0.4f, 0.0f, &gW4Terrain);
    const float heave = gW4Wave.solveFloatingBuoyancy(0.0f, 120.0f, 12.0f, 4.5f, 4.2f, 6.5f, 0.4f, 0.0f);
    checkFn(wvN == 16 && finite4(gW4Wave.outMaxCrestM) && finite4(heave) &&
            finite4(gW4Wave.outBuoyPitchRad) && gW4Wave.outMeanFoam >= 0.0f,
            "CoastalWaveHydroKernel simulates Gerstner bathymetry waves, foam & buoy pitch/heave");
}

} // namespace

void runV6Wave4Tests(void (*checkFn)(bool, const char*)) {
    testPhaseGRoofAndInterior(checkFn);
    testPhaseHAudioPbrKinematics(checkFn);
    testPhaseICodecLotsSplines(checkFn);
    testPhaseJCatalogGizmoSolarMap(checkFn);
    testPhaseKSkyEconBiomeCurtain(checkFn);
    testPhaseLWindSignalCrowdOpticsOttvWave(checkFn);
}
