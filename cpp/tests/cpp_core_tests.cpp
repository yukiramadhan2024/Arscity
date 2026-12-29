#if !defined(__wasm__)
#include <cmath>
#include <cstdio>
#include <cstring>
#endif

#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/spatial/SpatialHashGrid.hpp"
#include "core/terrain/TerrainKernel.hpp"
#include "core/simulation/TrafficKernel.hpp"
#include "core/simulation/PedestrianKernel.hpp"
#include "core/simulation/FloodSimulationKernel.hpp"
#include "core/textures/PbrTextureKernel.hpp"
#include "core/analysis/UrbanAnalysisKernel.hpp"
#include "core/zoning/ZoningGeometryKernel.hpp"
#include "core/roads/RoadGeometryKernel.hpp"
#include "core/physics/PhysicsLodKernel.hpp"
#include "core/aesthetics/SubdivisionAestheticKernel.hpp"
#include "core/world/BiomeFloraKernel.hpp"
#include "core/roads/RoadSpatialKernel.hpp"
#include "core/geometry/MeshBufferKernel.hpp"

extern void runV6GeometryTransitTests(void (*checkFn)(bool, const char*));
extern void runV6Wave2Tests(void (*checkFn)(bool, const char*));
extern void runV6Wave3Tests(void (*checkFn)(bool, const char*));
extern void runV6Wave4Tests(void (*checkFn)(bool, const char*));
extern void runV140KernelTests(void (*checkFn)(bool, const char*));

using namespace arscity::math;
using namespace arscity::spatial;
using namespace arscity::terrain;
using namespace arscity::simulation;
using namespace arscity::textures;
using namespace arscity::analysis;
using namespace arscity::zoning;
using namespace arscity::roads;
using namespace arscity::physics;
using namespace arscity::aesthetics;
using namespace arscity::world;
using namespace arscity::geometry;

namespace {

int32_t gTestsRun = 0;
int32_t gTestsFailed = 0;
uint32_t gFailMask = 0;

inline bool isFiniteF(float v) noexcept {
    return (v == v) && (v > -1e30f) && (v < 1e30f);
}

inline void check(bool cond, const char* msg) noexcept {
    const int32_t idx = gTestsRun++;
    if (!cond) {
        gTestsFailed++;
        if (idx < 32) gFailMask |= (1u << static_cast<uint32_t>(idx));
#if !defined(__wasm__)
        std::fprintf(stderr, "[FAIL #%d] %s\n", idx, msg);
#else
        (void)msg;
#endif
    }
}

inline bool nearf(float a, float b, float eps = 1e-3f) noexcept {
    return absf(a - b) <= eps;
}

TerrainKernel gTerrain;
TrafficKernel gTraffic;
PedestrianKernel gPeds;
FloodSimulationKernel gFlood;
PbrTextureKernel gPbr;
UrbanAnalysisKernel gAnalysis;
ZoningGeometryKernel gZoning;
RoadGeometryKernel gRoads;
PhysicsLodKernel gPhysicsLod;
SubdivisionAestheticKernel gAesthetics;
BiomeFloraKernel gFlora;
RoadSpatialKernel gRoadSpatial;
MeshBufferKernel gMeshBuf;

void testMathAndSpatialHash() noexcept {
    // Verify trigonometric identities sin^2 + cos^2 == 1 and known reference angles
    bool trigOk = true;
    for (int i = -36; i <= 36; ++i) {
        const float x = static_cast<float>(i) * 0.17f;
        const float s = sinf_det(x);
        const float c = cosf_det(x);
        if (!nearf(s * s + c * c, 1.0f, 1e-4f)) trigOk = false;
    }
    check(trigOk, "sinf_det^2 + cosf_det^2 == 1 across full range");
    check(nearf(sinf_det(HALF_PI), 1.0f, 1e-4f), "sinf_det(PI/2) == 1");
    check(nearf(cosf_det(PI), -1.0f, 1e-4f), "cosf_det(PI) == -1");
    check(nearf(atan2f_det(1.0f, 1.0f), PI * 0.25f, 1e-4f), "atan2f_det(1,1) == PI/4");
    check(nearf(acosf_det(0.5f), PI / 3.0f, 1e-4f), "acosf_det(0.5) == PI/3");

    SpatialHashGrid<256, 512> grid;
    grid.clear(10.0f);
    grid.insert(10, 5.0f, 5.0f);
    grid.insert(20, 8.0f, 7.0f);
    grid.insert(30, 85.0f, 90.0f);

    int32_t foundClose = 0;
    bool foundFar = false;
    grid.queryRadius(6.0f, 6.0f, 5.0f, [&](int32_t id) -> bool {
        if (id == 10 || id == 20) foundClose++;
        if (id == 30) foundFar = true;
        return true;
    });
    check(foundClose == 2 && !foundFar, "SpatialHashGrid O(1) radius query returns exact neighbors");
}

void testTerrainKernel() noexcept {
    gTerrain.configure(400.0f, 64);
    check(gTerrain.vertCount == 65 * 65, "TerrainKernel configures 65x65 vertices");

    gTerrain.applySculptBrush(BRUSH_MOUNTAIN, 0.0f, 0.0f, 55.0f, 12.0f, 0.0f);
    gTerrain.applySculptBrush(BRUSH_LOWER, -140.0f, 0.0f, 45.0f, 6.0f, 0.0f);
    const float centerH = gTerrain.getHeightAt(0.0f, 0.0f);
    const float seaH = gTerrain.getHeightAt(-140.0f, 0.0f);
    check(centerH > 10.0f, "Mountain sculpt raises center height > 10m");
    check(seaH < -1.0f, "Lower sculpt creates seabed < -1m");

    gTerrain.updateBiomeColors(false);
    bool allFinite = true;
    for (int32_t i = 0; i < gTerrain.vertCount * 3; ++i) {
        if (!isFiniteF(gTerrain.colors[i]) || !isFiniteF(gTerrain.normals[i])) {
            allFinite = false;
            break;
        }
    }
    check(allFinite, "TerrainKernel normals and biome colors have 0 NaN values");

    gTerrain.expandMapBoundsBilinear(400.0f, 64, 800.0f, 128, 4, centerH);
    const float centerAfter = gTerrain.getHeightAt(0.0f, 0.0f);
    check(nearf(centerAfter, centerH, 1e-3f), "TerrainKernel expandMapBoundsBilinear preserves (0,0) center height");
    check(gTerrain.vertCount == 129 * 129, "TerrainKernel expands cleanly to 129x129 grid");
}

void testTrafficAntiPileupAndScale500() noexcept {
    gTraffic.resetRoadNetwork();
    const int32_t nC = gTraffic.addNode(1, 0, 0, 0);
    const int32_t nW = gTraffic.addNode(2, -90, 0, 0);
    const int32_t nE = gTraffic.addNode(3, 90, 0, 0);
    const int32_t nN = gTraffic.addNode(4, 0, 0, -90);
    const int32_t nS = gTraffic.addNode(5, 0, 0, 90);
    const int32_t nNE = gTraffic.addNode(6, 90, 0, -90);
    const int32_t nSW = gTraffic.addNode(7, -90, 0, 90);

    auto addStraight = [&](int32_t id, int32_t a, int32_t b, int32_t type, float w) {
        const Vec3 p0 = gTraffic.nodes[a].pos;
        const Vec3 p3 = gTraffic.nodes[b].pos;
        const Vec3 p1{lerpf(p0.x, p3.x, 0.33f), 0.0f, lerpf(p0.z, p3.z, 0.33f)};
        const Vec3 p2{lerpf(p0.x, p3.x, 0.67f), 0.0f, lerpf(p0.z, p3.z, 0.67f)};
        gTraffic.addEdge(id, a, b, type, w, (p3 - p0).length(), p0, p1, p2, p3);
    };
    addStraight(1, nW, nC, 0, 26.0f);
    addStraight(2, nC, nE, 0, 26.0f);
    addStraight(3, nN, nC, 1, 16.0f);
    addStraight(4, nC, nS, 1, 16.0f);
    addStraight(5, nE, nNE, 2, 9.0f);
    addStraight(6, nNE, nN, 2, 9.0f);
    addStraight(7, nW, nSW, 2, 9.0f);
    addStraight(8, nSW, nS, 2, 9.0f);

    const int32_t spawned = gTraffic.rebuildAgents(75, nullptr);
    check(spawned >= 12, "TrafficKernel spawns vehicles across multi-intersection network");

    float minSameLaneObserved = 1e9f;
    int32_t obbOverlaps = 0;
    int32_t scooterCount = 0;
    for (int32_t i = 0; i < gTraffic.agentCount; ++i) {
        if (gTraffic.agentIsScooter[i]) scooterCount++;
    }
    check(scooterCount > 0, "TrafficKernel spawns unified scooters alongside cars");

    for (int32_t step = 0; step < 200; ++step) {
        gTraffic.step(0.05f, nullptr, true);
        for (int32_t i = 0; i < gTraffic.agentCount; ++i) {
            const Vec3 pi{gTraffic.agentPosX[i], gTraffic.agentPosY[i], gTraffic.agentPosZ[i]};
            const float fxi = sinf_det(gTraffic.agentYaw[i]);
            const float fzi = cosf_det(gTraffic.agentYaw[i]);
            for (int32_t j = i + 1; j < gTraffic.agentCount; ++j) {
                const Vec3 pj{gTraffic.agentPosX[j], gTraffic.agentPosY[j], gTraffic.agentPosZ[j]};
                const float dx = pj.x - pi.x;
                const float dz = pj.z - pi.z;
                const float d = (pi - pj).length();
                const bool mixedScooterCar = gTraffic.agentIsScooter[i] != gTraffic.agentIsScooter[j];
                if (!mixedScooterCar) {
                    if (!gTraffic.agentIsScooter[i] && d < minSameLaneObserved) minSameLaneObserved = d;
                } else {
                    const float longProj = absf(dx * fxi + dz * fzi);
                    const float latProj = absf(dx * -fzi + dz * fxi);
                    if (longProj < (gTraffic.agentHalfLength[i] + gTraffic.agentHalfLength[j]) &&
                        latProj < (gTraffic.agentHalfWidth[i] + gTraffic.agentHalfWidth[j])) {
                        obbOverlaps++;
                    }
                }
            }
        }
    }
    check(minSameLaneObserved >= 3.8f, "TrafficKernel maintains >= 3.8m separation across 200 multi-intersection frames");
    check(obbOverlaps == 0, "TrafficKernel maintains 0 physical OBB overlaps between cars and scooters");

    const int32_t countBeforeRemove = gTraffic.agentCount;
    check(countBeforeRemove >= 10, "TrafficKernel has vehicles before removeAgent test");
    const bool removed = gTraffic.removeAgent(0);
    gTraffic.writeOutputMatrices(true);
    check(removed && gTraffic.agentCount == countBeforeRemove - 1, "TrafficKernel::removeAgent removes hijacked vehicle cleanly");
    check(isFiniteF(gTraffic.bodyMatrices[0][12]), "TrafficKernel keeps finite Mat4 buffers after removeAgent");

    if (gTraffic.agentCount > 0) {
        const float px = gTraffic.agentPosX[0] + sinf_det(gTraffic.agentYaw[0]) * 4.0f;
        const float py = gTraffic.agentPosY[0];
        const float pz = gTraffic.agentPosZ[0] + cosf_det(gTraffic.agentYaw[0]) * 4.0f;
        gTraffic.setPlayerObstacle(1, px, py, pz);
        for (int32_t s = 0; s < 10; ++s) gTraffic.step(0.05f, nullptr, false);
        check(gTraffic.agentCurSpeed[0] < 3.0f, "TrafficKernel brakes when player car obstacle is directly ahead");
        gTraffic.setPlayerObstacle(0, 0.0f, 0.0f, 0.0f);
    }

    // 500-vehicle high-scale arena test
    gTraffic.resetRoadNetwork();
    int32_t nodeId = 1;
    int32_t edgeId = 1;
    for (int32_t row = 0; row < 25; ++row) {
        const float z = static_cast<float>(row - 12) * 45.0f;
        const int32_t a = gTraffic.addNode(nodeId++, -300.0f, 0.0f, z);
        const int32_t b = gTraffic.addNode(nodeId++,  300.0f, 0.0f, z);
        gTraffic.addEdge(
            edgeId++, a, b, 0, 26.0f, 600.0f,
            {-300.0f, 0.0f, z}, {-100.0f, 0.0f, z}, {100.0f, 0.0f, z}, {300.0f, 0.0f, z}
        );
    }
    const int32_t highSpawn = gTraffic.rebuildAgents(500, nullptr);
    check(highSpawn >= 400 && highSpawn <= 500, "TrafficKernel supports high-scale 500-vehicle arena");
    for (int32_t s = 0; s < 20; ++s) {
        gTraffic.step(0.016f, nullptr, false);
    }
    check(isFiniteF(gTraffic.bodyMatrices[0][12]), "TrafficKernel writes finite Mat4 output buffers at 500-car scale");
}

void testPedestrianArticulationAndScale1000() noexcept {
    gPeds.resetWorldData();
    for (int32_t row = 0; row < 12; ++row) {
        const float z = static_cast<float>(row - 6) * 42.0f;
        gPeds.addWalkableEdge(
            0, 26.0f, 5.5f, 0.2f, 320.0f,
            {-160.0f, 0.0f, z}, {-53.0f, 0.0f, z}, {53.0f, 0.0f, z}, {160.0f, 0.0f, z}
        );
        gPeds.addExclusionSegment(-160.0f, z, 160.0f, z, 13.0f);
        gPeds.addExclusionNode(-160.0f, z, 13.0f);
        gPeds.addExclusionNode( 160.0f, z, 13.0f);
    }

    const int32_t count = gPeds.rebuildAgents(1000, nullptr, true);
    check(count >= 900 && count <= 1000, "PedestrianKernel supports 1,000-NPC articulated arena");

    int32_t walkingIdx = -1;
    for (int32_t i = 0; i < count; ++i) {
        if (gPeds.agentCurSpeed[i] > 0.2f) {
            walkingIdx = i;
            break;
        }
    }
    check(walkingIdx >= 0, "PedestrianKernel has active walking agents");

    float initThigh[16];
    float initCalf[16];
    for (int32_t k = 0; k < 16; ++k) {
        initThigh[k] = gPeds.leftThighMatrices[walkingIdx * 16 + k];
        initCalf[k]  = gPeds.leftCalfMatrices[walkingIdx * 16 + k];
    }

    bool anyOnAsphalt = false;
    for (int32_t s = 0; s < 30; ++s) {
        gPeds.step(0.05f, nullptr, true);
        for (int32_t i = 0; i < gPeds.agentCount; ++i) {
            if (gPeds.isPointOnRoadOrIntersection(gPeds.agentPosX[i], gPeds.agentPosZ[i])) {
                anyOnAsphalt = true;
                break;
            }
        }
    }
    check(!anyOnAsphalt, "0 of 1,000 NPCs ever intrude onto road asphalt or intersections");

    float thighDiff = 0.0f;
    float calfDiff = 0.0f;
    for (int32_t m = 0; m < 12; ++m) {
        thighDiff += absf(initThigh[m] - gPeds.leftThighMatrices[walkingIdx * 16 + m]);
        calfDiff  += absf(initCalf[m]  - gPeds.leftCalfMatrices[walkingIdx * 16 + m]);
    }
    check(thighDiff > 0.05f && calfDiff > 0.05f, "PedestrianKernel rotates thigh & calf matrices during stride");
    check(gPeds.umbrellaCount > 0, "PedestrianKernel populates rain umbrella matrices");
}

void testPhase2PbrAnalysisAndZoning() noexcept {
    // 1. Freestanding log10f & pow10f precision check
    check(nearf(log10f_det(100.0f), 2.0f, 1e-3f), "log10f_det(100) == 2.0");
    check(nearf(pow10f_det(3.0f), 1000.0f, 1.0f), "pow10f_det(3) == 1000.0");

    // 2. PBR Texture Synthesis Kernel (256x256 brick-like ramp -> Gaussian + Sobel + AO + Roughness)
    const int32_t dim = 256;
    for (int32_t y = 0; y < dim; ++y) {
        for (int32_t x = 0; x < dim; ++x) {
            const bool mortar = (y % 32) < 3 || ((x + (y / 32) * 16) % 64) < 3;
            gPbr.heightIn[y * dim + x] = mortar ? 0.15f : 0.88f;
        }
    }
    gPbr.synthesizePbrMaps(dim, dim, 3.2f, 2, 0);
    // Flat brick center should point strongly up in tangent-space Z (> 230) and alpha == 255
    const int32_t centerPx = (16 * dim + 16) * 4;
    check(gPbr.normalRGBA[centerPx + 2] > 230 && gPbr.normalRGBA[centerPx + 3] == 255, "PbrTextureKernel flat normal Z > 230");
    // Mortar crevice should have darker AO than brick face
    const int32_t mortarPx = (1 * dim + 16) * 4;
    check(gPbr.aoRGBA[mortarPx] < gPbr.aoRGBA[centerPx], "PbrTextureKernel darkens crevice AO vs raised brick face");

    // 3. Urban Analysis Kernel (Inundation + Acoustics + Thermal + Solar)
    gAnalysis.reset();
    gTerrain.configure(400.0f, 64);
    gTerrain.applySculptBrush(BRUSH_LOWER, 0.0f, 0.0f, 40.0f, 4.0f, 0.0f);
    const int32_t inunCount = gAnalysis.detectTopographicInundations(&gTerrain, 100.0f, 20.0f, 0.55f);
    check(inunCount > 0, "UrbanAnalysisKernel detects topographic inundation depressions");

    AnalysisBuilding b0{};
    b0.x = 0.0f; b0.z = 12.0f; b0.width = 10.0f; b0.length = 12.0f;
    b0.rotationY = 0.0f; b0.heightM = 6.4f; b0.totalFloorArea = 120.0f;
    b0.roofOverhang = 1.4f; b0.gsbFrontM = 5.0f; b0.hasCrossVent = 1;
    gAnalysis.addBuilding(b0);
    gAnalysis.addRoad(0.0f, 0.0f, 20.0f, 76.0f);
    gAnalysis.addTree(5.0f, 12.0f, 3.2f, 5.0f, 1);
    gAnalysis.addLot(10.0f, 12.0f, 35.0f, 50.0f);

    gAnalysis.evaluateAcousticsBatch();
    check(gAnalysis.acReceivedOutdoorDba[0] > 45.0f && gAnalysis.acIndoorDba[0] < gAnalysis.acReceivedOutdoorDba[0],
          "UrbanAnalysisKernel computes SNI road attenuation & indoor damping");

    gAnalysis.evaluateThermalBatch(32.5f);
    check(gAnalysis.thIndoorTempC[0] < 27.0f && gAnalysis.thHasShadeTrees[0] == 1,
          "UrbanAnalysisKernel computes tropical cooling with cross-vent + banyan + green lot");

    gAnalysis.evaluateSolarBatch(-0.85f, 0.50f, 0.15f, 0.52f, 0.92f, 1);
    check(gAnalysis.solWestScore[0] > gAnalysis.solEastScore[0] && gAnalysis.solShadowLenM[0] > 5.0f,
          "UrbanAnalysisKernel computes afternoon west facade solar heat & shadow length");

    // 4. Spatial Zoning Geometry Kernel (Shoelace, PointInPoly, Rotated OBB SAT, Lot Compliance)
    gZoning.reset();
    // 20x10 rectangle -> area 200, centroid (10, 5)
    gZoning.polyVerts[0] = 0.0f;  gZoning.polyVerts[1] = 0.0f;
    gZoning.polyVerts[2] = 20.0f; gZoning.polyVerts[3] = 0.0f;
    gZoning.polyVerts[4] = 20.0f; gZoning.polyVerts[5] = 10.0f;
    gZoning.polyVerts[6] = 0.0f;  gZoning.polyVerts[7] = 10.0f;
    gZoning.computePolygonAreaAndCentroid(4);
    check(nearf(gZoning.polyOutArea, 200.0f, 1e-2f) && nearf(gZoning.polyOutCentroidX, 10.0f, 1e-2f),
          "ZoningGeometryKernel computes exact Shoelace area & centroid");
    check(gZoning.isPointInPolygon(10.0f, 5.0f, 4) && !gZoning.isPointInPolygon(25.0f, 5.0f, 4),
          "ZoningGeometryKernel point-in-polygon classifies interior vs exterior");

    gZoning.addExistingOBB(0.0f, 0.0f, 10.0f, 10.0f, 0.0f, 0.0f);
    gZoning.addRoadSegment(-50.0f, -20.0f, 50.0f, -20.0f, 6.0f);
    gZoning.addCandidateOBB(4.0f, 0.0f, 8.0f, 8.0f, 0.3f, 2.0f);   // overlaps existing building (flag bit0)
    gZoning.addCandidateOBB(30.0f, -15.0f, 8.0f, 8.0f, 0.0f, 3.0f); // intrudes road + GSB (flag bit1)
    gZoning.addCandidateOBB(30.0f, 20.0f, 8.0f, 8.0f, 0.0f, 3.0f);  // valid (flag 0)
    const int32_t validCands = gZoning.checkCandidatesBatch();
    check(validCands == 1 && (gZoning.candidateFlags[0] & 1) != 0 && (gZoning.candidateFlags[1] & 2) != 0 && gZoning.candidateFlags[2] == 0,
          "ZoningGeometryKernel OBB SAT & road GSB batch check matches exact flags");

    gZoning.addLotComplianceInput({400.0f, 200.0f, 400.0f, 120.0f, 0.60f, 1.50f, 0.20f}); // compliant (50% KDB, 1.0 KLB, 30% KDH)
    gZoning.addLotComplianceInput({400.0f, 320.0f, 800.0f, 40.0f,  0.60f, 1.50f, 0.20f}); // violates all 3 (mask 7)
    const int32_t compliantLots = gZoning.evaluateLotsComplianceBatch();
    check(compliantLots == 1 && gZoning.lotViolationMask[0] == 0 && gZoning.lotViolationMask[1] == 7,
          "ZoningGeometryKernel evaluates batch KDB/KLB/KDH compliance accurately");
}

void testPhase3RoadsPhysicsLodAndAesthetics() noexcept {
    // 1. RoadGeometryKernel: Bridge + Hermite abutment ramp + 5-point hillside clamping ribbon
    for (int32_t i = 0; i < 21; ++i) {
        gRoads.distances[i] = static_cast<float>(i) * 1.25f;
        gRoads.rawGroundY[i] = (i >= 8 && i <= 12) ? -1.4f : 0.45f;
    }
    const int32_t bridgeFlag = gRoads.computeBridgeAndRampProfile(21, 6.0f);
    check(bridgeFlag == 1 && gRoads.isBridgeSample[10] == 1 && gRoads.effectiveGroundY[10] >= 0.44f &&
          gRoads.isAbutmentSample[6] == 1 && gRoads.rampBlendFactor[6] > 0.0f && gRoads.rampBlendFactor[6] < 1.0f,
          "RoadGeometryKernel builds C1 Hermite abutment ramp and raised bridge deck");

    gTerrain.configure(400.0f, 64);
    for (int32_t i = 0; i < gTerrain.vertCount; ++i) {
        const int32_t row = i / 65;
        const int32_t col = i % 65;
        const float wx = -200.0f + (static_cast<float>(col) / 64.0f) * 400.0f;
        const float wz = -200.0f + (static_cast<float>(row) / 64.0f) * 400.0f;
        gTerrain.heights[i] = (absf(wx) < 12.0f) ? -1.5f : maxf(0.0f, wz * 0.08f);
    }
    const int32_t ribVerts = gRoads.tessellateCarriagewayRibbon(
        &gTerrain, -40.0f, 0.0f, -15.0f, 12.0f, 15.0f, 12.0f, 40.0f, 24.0f,
        7.0f, 40, 6.0f, 0, 0.0f, 0, 0.0f
    );
    bool ribbonValid = (ribVerts == 82 && gRoads.hasBridge == 1);
    for (int32_t v = 0; v < ribVerts; ++v) {
        if (!isFiniteF(gRoads.ribbonPositions[v * 3]) || !isFiniteF(gRoads.ribbonPositions[v * 3 + 1])) {
            ribbonValid = false;
            break;
        }
    }
    check(ribbonValid && gRoads.roadBaseY[40] >= gTerrain.getHeightAt(40.0f, 24.0f) + 0.09f,
          "RoadGeometryKernel tessellates hillside + bridge carriageway ribbon above terrain");

    // 2. PhysicsLodKernel: O(1) Furniture Spatial Hash + Slide + Jump Clearance + Outward Escape
    gPhysicsLod.resetColliders(4.0f);
    gPhysicsLod.addFurnitureCollider(101, 1, 0.0f, 0.0f, 0.0f, 0.85f, 1.4f, 1.0f, 0.0f); // Table: padW=0.9, padD=0.7
    gPhysicsLod.addFurnitureCollider(102, 1, 5.0f, 0.0f, 0.0f, 0.20f, 2.0f, 2.0f, 0.0f); // Low rug (ignored)
    check(gPhysicsLod.testFurnitureMoveLocal2D(0.0f, 1.2f, 0.0f, 0.55f, 0.0f, 1, -1, 0.20f) == 0,
          "PhysicsLodKernel blocks walking into solid tall furniture");
    check(gPhysicsLod.testFurnitureMoveLocal2D(5.0f, 1.5f, 5.0f, 0.2f, 0.0f, 1, -1, 0.20f) == 1,
          "PhysicsLodKernel ignores low rugs (<= 0.4m)");
    check(gPhysicsLod.testFurnitureMoveLocal2D(0.0f, 1.2f, 0.0f, 0.2f, 0.85f, 1, -1, 0.20f) == 1,
          "PhysicsLodKernel allows jump clearance above furniture top");
    check(gPhysicsLod.testFurnitureMoveLocal2D(0.2f, 0.2f, 0.5f, 0.4f, 0.0f, 1, -1, 0.20f) == 1,
          "PhysicsLodKernel allows outward escape when already overlapping");
    const int32_t slideRes = gPhysicsLod.resolveFurnitureSlideWorld2D(
        0.0f, 0.0f, 0.0f, 0.0f, 0.80f, 0.15f, -0.25f, 0.0f, 1, -1, 0.20f
    );
    check(slideRes == 2 && nearf(gPhysicsLod.outSlideDx, 0.15f, 1e-4f) && nearf(gPhysicsLod.outSlideDz, 0.0f, 1e-4f),
          "PhysicsLodKernel resolves clean axis-separated wall/furniture slide");

    // 3. PhysicsLodKernel: Batch Spatial LOD Hysteresis & FP Hybrid Culling
    gPhysicsLod.resetLodBuildings();
    gPhysicsLod.addLodBuilding(0.0f, 0.0f, 10.0f, 10.0f, 0.0f, -1, 0);   // cam inside/near -> d=0 -> Z0
    gPhysicsLod.addLodBuilding(30.5f, 0.0f, 10.0f, 10.0f, 0.0f, 0, 0);  // edge dist 25.5m (deadband keeps Z0)
    gPhysicsLod.addLodBuilding(30.5f, 0.0f, 10.0f, 10.0f, 0.0f, 1, 0);  // edge dist 25.5m (deadband keeps Z1)
    gPhysicsLod.addLodBuilding(85.0f, 0.0f, 10.0f, 10.0f, 0.0f, 1, 0);  // edge dist 80m -> Z2
    gPhysicsLod.evaluateLodBatch(0.0f, 0.0f, 0, 0, 0);
    check(gPhysicsLod.outZone[0] == 0 && gPhysicsLod.outZone[1] == 0 &&
          gPhysicsLod.outZone[2] == 1 && gPhysicsLod.outZone[3] == 2 &&
          gPhysicsLod.outCountZ0 == 2 && gPhysicsLod.outCountZ1 == 1 && gPhysicsLod.outCountZ2 == 1,
          "PhysicsLodKernel evaluates batch rotated footprint distance and dual hysteresis cleanly");
    gPhysicsLod.evaluateLodBatch(0.0f, 0.0f, 1, 0, 0);
    check(gPhysicsLod.outZone[3] == 0 && (gPhysicsLod.outVisFlags[0] & 1) != 0 && (gPhysicsLod.outVisFlags[0] & 2) == 0 &&
          (gPhysicsLod.outVisFlags[3] & 1) == 0 && (gPhysicsLod.outVisFlags[3] & 2) != 0,
          "PhysicsLodKernel First-Person keeps exterior Zone 0 while culling far interior/frustum (<55m/<20m)");

    // 4. SubdivisionAestheticKernel: 4 Topologies + Street Corridor A1-A10 Batch
    const int32_t gridCount = gAesthetics.generateDistrictParcels(0, 0, 120, 90, 0.0f, TOPO_GRID, 12, 18, 7, 3.0f, 1, 3, 0, 42u);
    const int32_t curvyCount = gAesthetics.generateDistrictParcels(0, 0, 120, 100, 0.0f, TOPO_CURVY, 12, 18, 7, 3.0f, 1, 3, 0, 42u);
    const int32_t culCount = gAesthetics.generateDistrictParcels(0, 0, 90, 90, 0.0f, TOPO_CUL_DE_SAC, 12, 18, 7, 3.0f, 1, 3, 0, 42u);
    const int32_t superCount = gAesthetics.generateDistrictParcels(0, 0, 120, 120, 0.0f, TOPO_SUPERBLOCK, 12, 18, 7, 3.0f, 1, 3, 2, 42u);
    check(gridCount >= 8 && curvyCount >= 8 && culCount >= 8 && superCount >= 10 &&
          gAesthetics.parcelZoneCode[superCount - 1] == 3,
          "SubdivisionAestheticKernel generates all 4 topologies including Superblock central green courtyard");

    gAesthetics.resetCorridors();
    gAesthetics.addCorridor(6.0f, 12.0f, 1, 0, 8.0f, 10.0f, 0, 0);   // H/W = 0.5 -> baik
    gAesthetics.addCorridor(18.0f, 12.0f, 1, 1, 9.0f, 10.0f, 0, 0);  // H/W = 1.5 -> terlalu sempit
    gAesthetics.addCorridor(2.0f, 20.0f, 0, 0, -1.0f, 0.0f, 0, 0);   // H/W = 0.1 no trees -> terlalu terbuka
    const int32_t cMono = gAesthetics.addCorridor(6.0f, 12.0f, 1, 0, -1.0f, 0.0f, 10, 1); // 10 identical -> score 35
    for (int32_t k = 0; k < 10; ++k) gAesthetics.appendCorridorRowFloor(cMono, 2);
    const int32_t evaluated = gAesthetics.evaluateCorridorsBatch();
    check(evaluated == 4 && gAesthetics.outStatusCode[0] == CORRIDOR_BAIK &&
          gAesthetics.outStatusCode[1] == CORRIDOR_TERLALU_SEMPIT &&
          gAesthetics.outStatusCode[2] == CORRIDOR_TERLALU_TERBUKA &&
          gAesthetics.outHeightVarScore[3] == 35,
          "SubdivisionAestheticKernel matches StreetAnalyzer A1-A10 rules across all edge cases");
}

void testStage2RoadGradingAndBiomeFlora() noexcept {
    // 1. TerrainKernel road corridor grading + circular pad
    gTerrain.configure(400.0f, 100);
    gTerrain.resetRoadGradeSegments();
    gTerrain.addRoadGradeSegment(0.0f, -40.0f, 0.0f, 0.0f, 40.0f, 8.0f);
    const int32_t modRoad = gTerrain.gradeRoadCorridor(6.0f, 5.5f);
    check(modRoad > 20, "TerrainKernel gradeRoadCorridor shapes uphill corridor subgrade");
    const float bedH = gTerrain.getHeightAt(8.0f, 0.0f);
    check(bedH <= 4.0f - 0.35f + 0.02f, "TerrainKernel sloped subgrade clears halfWidth+2.5m by -0.35m");

    const int32_t modPad = gTerrain.gradeCircularPad(0.0f, 40.0f, 8.0f, 10.0f, 4.5f, true);
    check(modPad > 5, "TerrainKernel gradeCircularPad recesses intersection pad safely");

    // 2. Geographic preset generation + protected building circle + BiomeFloraKernel
    gTerrain.configure(400.0f, 96);
    gTerrain.resetProtectedCircles();
    gTerrain.addProtectedCircle(0.0f, 0.0f, 12.0f, 24.0f, 2.5f);
    gTerrain.applyGeographicPreset(2); // island
    check(nearf(gTerrain.getHeightAt(0.0f, 0.0f), 2.5f, 0.15f),
          "TerrainKernel applyGeographicPreset preserves protected building pad elevation");
    check(gTerrain.getHeightAt(190.0f, 190.0f) < -0.5f,
          "TerrainKernel island preset produces surrounding sea floor");

    gFlora.reset();
    gFlora.addRoadSegment(-40.0f, 0.0f, 40.0f, 0.0f, 6.2f);
    gFlora.addBuilding(0.0f, 0.0f, 10.0f, 10.0f, 0.0f);
    const int32_t planted = gFlora.populateRegion(&gTerrain, -195.0f, 195.0f, -195.0f, 195.0f);
    check(planted > 10 && gFlora.outPalmsCount > 0 && gFlora.outPinesCount > 0,
          "BiomeFloraKernel plants coconut palms along island coast and highland pines on volcanic slope");

    bool anyForbidden = false;
    for (int32_t i = 0; i < planted; ++i) {
        if (gFlora.outY[i] < 0.25f) { anyForbidden = true; break; }
        if (absf(gFlora.outX[i]) <= 7.5f && absf(gFlora.outZ[i]) <= 7.5f) { anyForbidden = true; break; }
        if (absf(gFlora.outZ[i]) < 6.0f && absf(gFlora.outX[i]) <= 40.0f) { anyForbidden = true; break; }
    }
    check(!anyForbidden, "BiomeFloraKernel respects strict water, road, and building exclusion masks");
}

void testStage3RoadSpatialAndMeshBuffer() noexcept {
    // 1. TerrainKernel::getDesignHeightAt reads roadDesignY over recessed bed
    gTerrain.configure(400.0f, 100);
    gTerrain.resetRoadGradeSegments();
    gTerrain.addRoadGradeSegment(-40.0f, 0.0f, 0.0f, 40.0f, 0.0f, 0.0f);
    gTerrain.gradeRoadCorridor(4.0f, 5.5f);
    check(gTerrain.getHeightAt(0.0f, 0.0f) < -0.10f && nearf(gTerrain.getDesignHeightAt(0.0f, 0.0f), 0.0f, 1e-2f),
          "TerrainKernel::getDesignHeightAt preserves 0m pre-recess elevation above trenched bed");

    // 2. RoadSpatialKernel curved Bezier query + exclusion slot
    gRoadSpatial.reset();
    const int32_t s0 = gRoadSpatial.addCubicEdge(-50, 0, -16, 12, 16, 12, 50, 0, 106.0f, 4.0f, 6.5f);
    const int32_t s1 = gRoadSpatial.addLinearEdge(0, -60, 0, 60, 13.0f, 18.5f);
    check(s0 == 0 && s1 == 1, "RoadSpatialKernel assigns contiguous edge slots");

    const int32_t hit = gRoadSpatial.queryNearestSample(1.5f, 20.0f, -1, 0.0f);
    check(hit == s1 && nearf(gRoadSpatial.outDist, 1.5f, 0.1f) && nearf(gRoadSpatial.outProjX, 0.0f, 0.2f),
          "RoadSpatialKernel finds nearest linear/curved road segment accurately");
    const int32_t hitExcl = gRoadSpatial.queryNearestSample(0.0f, 10.0f, s1, 50.0f);
    check(hitExcl == s0 && gRoadSpatial.outDist < 3.0f,
          "RoadSpatialKernel excludes excludedEdgeSlot cleanly");

    // 3. MeshBufferKernel Contact AO + 4x4 Transform + NormalMatrix
    gMeshBuf.positions[0] = 1.0f; gMeshBuf.positions[1] = 0.0f;  gMeshBuf.positions[2] = 0.0f;
    gMeshBuf.positions[3] = 1.0f; gMeshBuf.positions[4] = 2.0f;  gMeshBuf.positions[5] = 0.0f;
    gMeshBuf.positions[6] = 1.0f; gMeshBuf.positions[7] = 1.98f; gMeshBuf.positions[8] = 0.0f;
    for (int32_t k = 0; k < 9; ++k) gMeshBuf.colors[k] = 1.0f;
    gMeshBuf.normals[0] = 1.0f; gMeshBuf.normals[1] = 0.0f; gMeshBuf.normals[2] = 0.0f;
    gMeshBuf.normals[3] = 0.0f; gMeshBuf.normals[4] = 1.0f; gMeshBuf.normals[5] = 0.0f;
    gMeshBuf.normals[6] = 0.0f; gMeshBuf.normals[7] = 0.0f; gMeshBuf.normals[8] = 1.0f;

    gMeshBuf.applyContactAOVertexColors(3, 0.0f, 0.35f, 0.81f, 1, 2.0f, 0.35f);
    check(nearf(gMeshBuf.colors[0], 0.81f, 1e-3f) && nearf(gMeshBuf.colors[3], 0.81f, 1e-3f),
          "MeshBufferKernel applies bottom & top contact AO bands symmetrically");

    // 90-deg CCW rotation around Y: (x, y, z) -> (z, y, -x), translated (+10, +2, -5)
    for (int32_t k = 0; k < 16; ++k) gMeshBuf.mat16[k] = 0.0f;
    gMeshBuf.mat16[2] = -1.0f; gMeshBuf.mat16[5] = 1.0f; gMeshBuf.mat16[8] = 1.0f; gMeshBuf.mat16[15] = 1.0f;
    gMeshBuf.mat16[12] = 10.0f; gMeshBuf.mat16[13] = 2.0f; gMeshBuf.mat16[14] = -5.0f;
    gMeshBuf.transformPositionsAndNormals(3, 1);
    check(nearf(gMeshBuf.positions[0], 10.0f, 1e-4f) &&
          nearf(gMeshBuf.positions[1], 2.0f, 1e-4f) &&
          nearf(gMeshBuf.positions[2], -6.0f, 1e-4f) &&
          nearf(gMeshBuf.normals[2], -1.0f, 1e-4f),
          "MeshBufferKernel transforms positions and normals with inverse-transpose matrix");
}

void testStage4SerializerLotsAndMeshNormals() noexcept {
    // 1. TerrainKernel::healLegacyRecessedRoadbeds preserves rivers/lakes & heals dry -0.36m road trenches
    gTerrain.configure(400.0f, 64);
    for (int32_t r = 0; r <= 64; ++r) {
        const float vz = -200.0f + static_cast<float>(r) * (400.0f / 64.0f);
        for (int32_t c = 0; c <= 64; ++c) {
            const float vx = -200.0f + static_cast<float>(c) * (400.0f / 64.0f);
            const int32_t idx = r * 65 + c;
            // Dry land at 1.2m except a -0.36m legacy roadbed along Z=0 and a river at X=90
            if (absf(vx - 90.0f) < 10.0f) {
                gTerrain.heights[idx] = -0.36f;
            } else if (absf(vx + 80.0f) < 10.0f && absf(vz + 80.0f) < 10.0f) {
                gTerrain.heights[idx] = -0.35f; // inside lake
            } else if (absf(vz) < 7.0f) {
                gTerrain.heights[idx] = -0.36f; // legacy recessed dry roadbed
            } else {
                gTerrain.heights[idx] = 1.2f;
            }
        }
    }
    gTerrain.resetHealGeometry();
    gTerrain.addHealRoadSegment(-150.0f, 0.0f, 150.0f, 0.0f, 12.5f);
    gTerrain.addHealRiverSegment(90.0f, -150.0f, 90.0f, 150.0f);
    gTerrain.addHealLake(-80.0f, -80.0f, 12.0f);
    const int32_t healed = gTerrain.healLegacyRecessedRoadbeds();
    const int32_t centerDryIdx = 32 * 65 + 32;  // (0, 0) on dry roadbed
    const int32_t riverIdx = 32 * 65 + 47;      // (~93.75, 0) near river
    check(healed > 10 && gTerrain.heights[centerDryIdx] >= 1.1f && gTerrain.heights[riverIdx] < -0.30f,
          "TerrainKernel::healLegacyRecessedRoadbeds heals dry roadbed and protects river/lake");

    // 2. ZoningGeometryKernel::evaluateLotsSpatialBatch: inside, OUT_OF_BOUNDS, CROSS_LOTS, and GSB
    gZoning.resetSpatialEval();
    // Lot 0: [-20, 0] x [-20, 20] (front=edge 2 facing +Z), Lot 1: [0, 20] x [-20, 20]
    const float l0[8] = {-20.0f, -20.0f,  0.0f, -20.0f,  0.0f, 20.0f, -20.0f, 20.0f};
    const float l1[8] = {  0.0f, -20.0f, 20.0f, -20.0f, 20.0f, 20.0f,   0.0f, 20.0f};
    for (int32_t k = 0; k < 8; ++k) gZoning.spatialLotVerts[k] = l0[k];
    for (int32_t k = 0; k < 8; ++k) gZoning.spatialLotVerts[8 + k] = l1[k];
    gZoning.addSpatialLot(0, 4, 2, 0, 1, 3, 0);
    gZoning.addSpatialLot(4, 4, 2, 0, 1, 3, 0);

    // Bldg 0: cleanly inside Lot 0 [-15, -5] x [-5, 10] -> dFront=10, dSide=5, dRear=15
    const float b0[8] = {-15.0f, -5.0f, -5.0f, -5.0f, -5.0f, 10.0f, -15.0f, 10.0f};
    // Bldg 1: crosses Lot 0 and Lot 1 [-3, 3] x [0, 8] -> CROSS_LOTS (flag 2)
    const float b1[8] = {-3.0f, 0.0f, 3.0f, 0.0f, 3.0f, 8.0f, -3.0f, 8.0f};
    // Bldg 2: overhangs outside Lot 1 [+15, +24] x [0, 6] -> OUT_OF_BOUNDS (flag 1)
    const float b2[8] = {15.0f, 0.0f, 24.0f, 0.0f, 24.0f, 6.0f, 15.0f, 6.0f};
    for (int32_t k = 0; k < 8; ++k) gZoning.spatialBldVerts[k] = b0[k];
    for (int32_t k = 0; k < 8; ++k) gZoning.spatialBldVerts[8 + k] = b1[k];
    for (int32_t k = 0; k < 8; ++k) gZoning.spatialBldVerts[16 + k] = b2[k];
    gZoning.addSpatialBuilding(0, 4, -10.0f, 2.5f, 150.0f, 300.0f, 2);
    gZoning.addSpatialBuilding(4, 4,   0.0f, 4.0f,  48.0f,  48.0f, 1);
    gZoning.addSpatialBuilding(8, 4,  19.5f, 3.0f,  54.0f, 108.0f, 2);

    const int32_t totalSpatialMatches = gZoning.evaluateLotsSpatialBatch();
    check(totalSpatialMatches == 4 &&
          gZoning.spatialLotMatchCount[0] == 2 &&
          gZoning.spatialLotMatchCount[1] == 2 &&
          gZoning.spatialMatchOobFlag[0] == 0 &&
          gZoning.spatialMatchOobFlag[1] == 2 &&
          gZoning.spatialMatchOobFlag[2] == 2 &&
          gZoning.spatialMatchOobFlag[3] == 1 &&
          nearf(gZoning.spatialLotMinGsbFront[0], 10.0f, 1e-3f) &&
          nearf(gZoning.spatialLotMinGsbSide[0], 3.0f, 1e-3f),
          "ZoningGeometryKernel::evaluateLotsSpatialBatch detects inside, CROSS_LOTS, OUT_OF_BOUNDS & GSB");

    // 3. MeshBufferKernel::computeTriangleVertexNormals (indexed flat quad on XZ plane -> +Y normal)
    const float qPos[12] = {
        0.0f, 0.0f, 0.0f,
        1.0f, 0.0f, 0.0f,
        1.0f, 0.0f, 1.0f,
        0.0f, 0.0f, 1.0f
    };
    const uint32_t qIdx[6] = {0, 2, 1, 0, 3, 2};
    for (int32_t k = 0; k < 12; ++k) gMeshBuf.positions[k] = qPos[k];
    for (int32_t k = 0; k < 6; ++k) gMeshBuf.indices[k] = qIdx[k];
    gMeshBuf.computeTriangleVertexNormals(4, 6);
    check(nearf(gMeshBuf.normals[1], 1.0f, 1e-4f) &&
          nearf(gMeshBuf.normals[4], 1.0f, 1e-4f) &&
          nearf(gMeshBuf.normals[7], 1.0f, 1e-4f) &&
          nearf(gMeshBuf.normals[10], 1.0f, 1e-4f),
          "MeshBufferKernel::computeTriangleVertexNormals produces exact +Y unit normals");
}

void testV6FloodSignalsAndGathering() noexcept {
    // 1. FloodSimulationKernel: basin accumulation, low-KDH > high-KDH, drainage sink reduction, no NaN
    gTerrain.configure(400.0f, 64);
    for (int32_t r = 0; r <= 64; ++r) {
        const float vz = -200.0f + static_cast<float>(r) * (400.0f / 64.0f);
        for (int32_t c = 0; c <= 64; ++c) {
            const float vx = -200.0f + static_cast<float>(c) * (400.0f / 64.0f);
            const float dist = hypot2f(vx, vz);
            gTerrain.heights[r * 65 + c] = (dist < 40.0f) ? 0.1f : 2.5f;
        }
    }
    gFlood.configure(400.0f);
    gFlood.syncGroundFromTerrain(&gTerrain);
    gFlood.resetHydrologyModifiers();
    gFlood.applyLotKdhModifier(-15.0f, 0.0f, 12.0f, 12.0f, 0.05f); // low-KDH impermeable
    gFlood.applyLotKdhModifier( 60.0f, 0.0f, 12.0f, 12.0f, 0.45f); // high-KDH bioretention
    for (int32_t stepIdx = 0; stepIdx < 40; ++stepIdx) {
        gFlood.step(0.10f, 120.0f, 1.0f);
    }
    const float lowKdhDepth = gFlood.getWaterDepthAt(-15.0f, 0.0f);
    const float highKdhDepth = gFlood.getWaterDepthAt(60.0f, 0.0f);
    const float volBeforeDrain = gFlood.outTotalVolumeM3;
    check(gFlood.outMaxDepthM > 0.05f &&
          lowKdhDepth > highKdhDepth &&
          gFlood.outFloodedAreaM2 > 0.0f &&
          (gFlood.outMaxDepthM >= 0.0f),
          "FloodSimulationKernel pools monsoon water in basin & low-KDH retains more than high-KDH");

    gFlood.addDrainageCorridor(-50.0f, 0.0f, 50.0f, 0.0f, 30.0f, 0.025f);
    for (int32_t stepIdx = 0; stepIdx < 30; ++stepIdx) {
        gFlood.step(0.10f, 40.0f, 1.2f);
    }
    check(gFlood.outTotalVolumeM3 < volBeforeDrain,
          "FloodSimulationKernel subsurface drainage corridor reduces accumulated flood volume");

    // 2. TrafficKernel intersection signal phases & daily schedule
    gTraffic.resetRoadNetwork();
    gTraffic.setSignalsEnabled(1);
    gTraffic.setTimeOfDay(8.0f);
    const int32_t nC = gTraffic.addNode(1, 0.0f, 0.0f, 0.0f);
    const int32_t nW = gTraffic.addNode(2, -60.0f, 0.0f, 0.0f);
    const int32_t nE = gTraffic.addNode(3,  60.0f, 0.0f, 0.0f);
    const int32_t nN = gTraffic.addNode(4, 0.0f, 0.0f, -60.0f);
    const int32_t nS = gTraffic.addNode(5, 0.0f, 0.0f,  60.0f);
    gTraffic.addEdge(1, nW, nC, 1, 10.0f, 60.0f, {-60,0,0}, {-40,0,0}, {-20,0,0}, {0,0,0});
    gTraffic.addEdge(2, nC, nE, 1, 10.0f, 60.0f, {0,0,0}, {20,0,0}, {40,0,0}, {60,0,0});
    gTraffic.addEdge(3, nN, nC, 1, 10.0f, 60.0f, {0,0,-60}, {0,0,-40}, {0,0,-20}, {0,0,0});
    gTraffic.addEdge(4, nC, nS, 1, 10.0f, 60.0f, {0,0,0}, {0,0,20}, {0,0,40}, {0,0,60});
    gTraffic.rebuildAgents(12, nullptr);
    const uint8_t phaseInitial = gTraffic.nodeSignalPhase[nC];
    for (int32_t f = 0; f < 140; ++f) { // ~7.0s -> phase toggles
        gTraffic.step(0.05f, nullptr, false);
    }
    check(gTraffic.nodeSignalPhase[nC] != phaseInitial && gTraffic.signalClock > 6.5f,
          "TrafficKernel cycles intersection signal phases on degree>=3 nodes");

    // 3. PedestrianKernel plaza gathering hours
    gPeds.resetWorldData();
    gPeds.setTimeOfDay(13.5f);
    gPeds.setSignalClock(2.0f);
    gPeds.addPlazaZone(15.0f, 0.0f, 15.0f, 1.0f, 0.0f, 0.0f, 1.0f, 8.0f, 8.0f, 0.0f);
    const int32_t pedBuilt = gPeds.rebuildAgents(16, nullptr, false);
    gPeds.step(0.05f, nullptr, false);
    int32_t gatheringCount = 0;
    for (int32_t i = 0; i < pedBuilt; ++i) {
        if (gPeds.agentGathering[i] != 0) gatheringCount++;
    }
    check(pedBuilt > 0 && gatheringCount > 0,
          "PedestrianKernel activates social plaza gathering posture during daytime hours");

    // 4. RoadSpatialKernel 60-edge O(1) Chebyshev grid exact distance parity vs brute-force
    gRoadSpatial.reset();
    for (int32_t e = 0; e < 60; ++e) {
        const float col = static_cast<float>(e % 10) * 55.0f - 250.0f;
        const float row = static_cast<float>(e / 10) * 55.0f - 150.0f;
        if ((e & 1) == 0) {
            gRoadSpatial.addLinearEdge(col - 22.0f, row, col + 22.0f, row, 4.0f, 5.5f);
        } else {
            gRoadSpatial.addCubicEdge(col, row - 20.0f, col + 8.0f, row - 7.0f, col - 8.0f, row + 7.0f, col, row + 20.0f, 42.0f, 4.0f, 5.5f);
        }
    }
    bool gridParityOk = true;
    for (int32_t q = 0; q < 120; ++q) {
        const float qx = -275.0f + static_cast<float>((q * 37) % 550);
        const float qz = -180.0f + static_cast<float>((q * 53) % 360);
        const int32_t excl = (q % 5 == 0) ? (q % 60) : -1;
        const int32_t gotEdge = gRoadSpatial.queryNearestSample(qx, qz, excl, 120.0f);
        const float gotDist = gRoadSpatial.outDist;

        // Brute force exact distance across all edges
        float refBestSq = 120.0f * 120.0f;
        int32_t refEdge = -1;
        for (int32_t e = 0; e < gRoadSpatial.edgeCount; ++e) {
            if (e == excl) continue;
            const int32_t sStart = gRoadSpatial.edgeStartSeg[e];
            const int32_t sEnd = sStart + gRoadSpatial.edgeSegCount[e];
            for (int32_t s = sStart; s < sEnd; ++s) {
                const float l2 = gRoadSpatial.segLenSq[s];
                if (l2 <= 1e-6f) continue;
                const float ax = gRoadSpatial.segAx[s], az = gRoadSpatial.segAz[s];
                const float dx = gRoadSpatial.segBx[s] - ax, dz = gRoadSpatial.segBz[s] - az;
                const float u = clampf(((qx - ax) * dx + (qz - az) * dz) / l2, 0.0f, 1.0f);
                const float rx = qx - (ax + u * dx), rz = qz - (az + u * dz);
                const float dSq = rx * rx + rz * rz;
                if (dSq < refBestSq) {
                    refBestSq = dSq;
                    refEdge = e;
                }
            }
        }
        if (gotEdge != refEdge) {
            gridParityOk = false;
            break;
        }
        if (refEdge >= 0 && absf(gotDist - sqrtf_fast(refBestSq)) > 1e-3f) {
            gridParityOk = false;
            break;
        }
    }
    check(gridParityOk, "RoadSpatialKernel 2D grid matches brute-force distance & edge across 60 edges");
}

void testV80ApillSignalsAbi560() noexcept {
    // 1. Verify 4-phase coordinated APILL cycle with exact 2.5s yellow clearance
    gTraffic.resetRoadNetwork();
    gTraffic.setSignalsEnabled(1);
    gTraffic.setSignalTiming(6.0f, 2.5f);
    const int32_t nC = gTraffic.addNode(1, 0.0f, 0.0f, 0.0f);
    const int32_t nW = gTraffic.addNode(2, -70.0f, 0.0f, 0.0f);
    const int32_t nE = gTraffic.addNode(3,  70.0f, 0.0f, 0.0f);
    const int32_t nN = gTraffic.addNode(4, 0.0f, 0.0f, -70.0f);
    const int32_t nS = gTraffic.addNode(5, 0.0f, 0.0f,  70.0f);
    gTraffic.addEdge(1, nW, nC, 0, 12.0f, 70.0f, {-70,0,0}, {-46,0,0}, {-23,0,0}, {0,0,0});
    gTraffic.addEdge(2, nC, nE, 0, 12.0f, 70.0f, {0,0,0}, {23,0,0}, {46,0,0}, {70,0,0});
    gTraffic.addEdge(3, nN, nC, 1, 10.0f, 70.0f, {0,0,-70}, {0,0,-46}, {0,0,-23}, {0,0,0});
    gTraffic.addEdge(4, nC, nS, 1, 10.0f, 70.0f, {0,0,0}, {0,0,23}, {0,0,46}, {0,0,70});

    // nC is index 0 -> offset 0.0s: [0,6)=EW_GREEN(0), [6,8.5)=EW_YELLOW(1), [8.5,14.5)=NS_GREEN(2), [14.5,17.0)=NS_YELLOW(3)
    gTraffic.setSignalClock(1.0f);
    const uint8_t p0 = gTraffic.evaluateNodeSignalPhase(nC);
    gTraffic.setSignalClock(7.2f);
    const uint8_t p1 = gTraffic.evaluateNodeSignalPhase(nC);
    gTraffic.setSignalClock(10.0f);
    const uint8_t p2 = gTraffic.evaluateNodeSignalPhase(nC);
    gTraffic.setSignalClock(15.5f);
    const uint8_t p3 = gTraffic.evaluateNodeSignalPhase(nC);
    check(p0 == arscity::simulation::APILL_EW_GREEN &&
          p1 == arscity::simulation::APILL_EW_YELLOW &&
          p2 == arscity::simulation::APILL_NS_GREEN &&
          p3 == arscity::simulation::APILL_NS_YELLOW &&
          nearf(gTraffic.signalYellowSec, 2.5f, 1e-4f),
          "ABI 560 APILL 4-phase state machine cycles EW_GREEN -> EW_YELLOW(2.5s) -> NS_GREEN -> NS_YELLOW(2.5s)");

    // 2. Deterministic stop-line yielding to active RED and YELLOW signals
    gTraffic.rebuildAgents(14, nullptr);
    // Force EW_YELLOW (1): both N-S (red) and approaching E-W (yellow clearance) must yield at stop line
    gTraffic.setNodeSignalOverride(nC, arscity::simulation::APILL_EW_YELLOW);
    int32_t observedYieldTicks = 0;
    bool observedYieldFlag = false;
    for (int32_t stepIdx = 0; stepIdx < 160; ++stepIdx) {
        gTraffic.step(0.05f, nullptr, false);
        if (gTraffic.outYieldingSignalCount > 0) {
            observedYieldTicks++;
        }
        for (int32_t a = 0; a < gTraffic.agentCount; ++a) {
            if ((gTraffic.agentFlags[a] & arscity::simulation::TRAFFIC_FLAG_YIELDING_SIGNAL) != 0) {
                observedYieldFlag = true;
            }
        }
    }
    check(observedYieldTicks > 0 && observedYieldFlag,
          "ABI 560 TrafficKernel deterministically yields vehicles at stop lines on red/yellow APILL signals");

    // 3. Clearing override and switching to NS_GREEN releases held N-S traffic smoothly
    gTraffic.setNodeSignalOverride(nC, arscity::simulation::APILL_NS_GREEN);
    int32_t movingAfterGreen = 0;
    for (int32_t stepIdx = 0; stepIdx < 40; ++stepIdx) {
        gTraffic.step(0.05f, nullptr, false);
    }
    for (int32_t a = 0; a < gTraffic.agentCount; ++a) {
        if (gTraffic.agentCurSpeed[a] > 1.5f) movingAfterGreen++;
    }
    gTraffic.clearSignalOverrides();
    check(movingAfterGreen > 0,
          "ABI 560 TrafficKernel resumes vehicle flow smoothly when APILL signal flips to green");

    // 4. Local/alley-only 3-way junctions are NOT signalized by APILL (no invisible ghost red lights)
    const int32_t nLocalC = gTraffic.addNode(10, 200.0f, 0.0f, 200.0f);
    const int32_t nLocal1 = gTraffic.addNode(11, 160.0f, 0.0f, 200.0f);
    const int32_t nLocal2 = gTraffic.addNode(12, 240.0f, 0.0f, 200.0f);
    const int32_t nLocal3 = gTraffic.addNode(13, 200.0f, 0.0f, 240.0f);
    gTraffic.addEdge(10, nLocal1, nLocalC, 2, 8.0f, 40.0f, {160,0,200}, {173,0,200}, {186,0,200}, {200,0,200});
    gTraffic.addEdge(11, nLocalC, nLocal2, 2, 8.0f, 40.0f, {200,0,200}, {213,0,200}, {226,0,200}, {240,0,200});
    gTraffic.addEdge(12, nLocalC, nLocal3, 3, 5.0f, 40.0f, {200,0,200}, {200,0,213}, {200,0,226}, {200,0,240});
    check(gTraffic.isSignalizedIntersectionNode(nC) && !gTraffic.isSignalizedIntersectionNode(nLocalC),
          "ABI 560 TrafficKernel restricts automatic APILL signals to arterial/collector 3+/4-way junctions");

    // 5. PedestrianKernel synchronized zebra-cross obedience with ABI 560 TrafficKernel
    gPeds.resetWorldData();
    gPeds.addWalkableEdge(0, 12.0f, 2.0f, 0.16f, 70.0f, {-70,0,0}, {-46,0,0}, {-23,0,0}, {0,0,0});
    const int32_t zpCount = gPeds.rebuildAgents(6, nullptr, false);
    check(zpCount > 0, "ABI 560 zebra-cross test spawns sidewalk pedestrians");
    if (zpCount > 0) {
        // Place ped 0 near signalized junction nC walking East (+X), force NS_GREEN (E-W DON'T WALK)
        gPeds.agentZoneKind[0] = 0;
        gPeds.agentPosX[0] = -8.0f;
        gPeds.agentPosZ[0] = 5.5f;
        gPeds.agentYaw[0] = HALF_PI; // walking +X (EW)
        gPeds.agentPauseTimer[0] = 0.0f;
        gTraffic.setNodeSignalOverride(nC, arscity::simulation::APILL_NS_GREEN);
        gPeds.step(0.05f, nullptr, false, &gTraffic);
        const bool waitedOnRed = (gPeds.agentWaitingSignal[0] == 1 && nearf(gPeds.agentCurSpeed[0], 0.0f, 1e-4f));

        // Flip to EW_GREEN -> ped 0 is released to cross
        gTraffic.setNodeSignalOverride(nC, arscity::simulation::APILL_EW_GREEN);
        gPeds.step(0.05f, nullptr, false, &gTraffic);
        const bool releasedOnGreen = (gPeds.agentWaitingSignal[0] == 0 && gPeds.agentCurSpeed[0] > 0.05f);
        gTraffic.clearSignalOverrides();
        check(waitedOnRed && releasedOnGreen,
              "ABI 560 PedestrianKernel stops sidewalk pedestrians at red/yellow crosswalks and releases on green");
    }
}

void testV120ElevatedTraffic3D() noexcept {
    // 1. C1 smoothstep ramp elevation (0m -> +6.5m) & axle-aligned pitch
    gTraffic.resetRoadNetwork();
    const int32_t nGround0 = gTraffic.addNode(1, -60.0f, 0.0f, 0.0f);
    const int32_t nFly65   = gTraffic.addNode(2,   0.0f, 0.0f, 0.0f);
    const int32_t nFly125  = gTraffic.addNode(3,  60.0f, 0.0f, 0.0f);
    gTraffic.setNodeElevation(nGround0, 0.0f, 0);
    gTraffic.setNodeElevation(nFly65, 6.5f, 0);
    gTraffic.setNodeElevation(nFly125, 12.5f, 0);

    const int32_t eRamp1 = gTraffic.addEdge(
        1, nGround0, nFly65, 1, 10.0f, 60.0f,
        {-60,0,0}, {-40,0,0}, {-20,0,0}, {0,0,0}
    );
    const int32_t eRamp2 = gTraffic.addEdge(
        2, nFly65, nFly125, 1, 10.0f, 60.0f,
        {0,0,0}, {20,0,0}, {40,0,0}, {60,0,0}
    );
    gTraffic.setEdgeElevation(eRamp1, 0.0f, 6.5f);
    gTraffic.setEdgeElevation(eRamp2, 6.5f, 12.5f);

    const int32_t rampSpawn = gTraffic.rebuildAgents(4, nullptr);
    check(rampSpawn >= 2, "v12.0 TrafficKernel spawns vehicles on 3D smoothstep ramps");
    if (rampSpawn > 0) {
        // Place agent 0 at midpoint t=0.5 of eRamp1 (0 -> +6.5m): smooth(0.5)=0.5 => Y = 3.35m
        gTraffic.agentEdgeIdx[0] = eRamp1;
        gTraffic.agentDir[0] = 1;
        gTraffic.agentT[0] = 0.5f;
        gTraffic.step(0.016f, nullptr, false);
        const float midY = gTraffic.agentPosY[0];
        check(midY > 2.8f && midY < 3.9f && absf(gTraffic.agentPitch[0]) > 0.05f,
              "v12.0 TrafficKernel evaluates C1 smoothstep ramp elevation and positive axle pitch");
    }

    // 2. 3D Anti-Collision: |yA - yB| > 3.5f passes freely across ground vs +6.5m flyover vs +12.5m flyover
    gTraffic.resetRoadNetwork();
    gTraffic.setSignalsEnabled(1);
    const int32_t nGW = gTraffic.addNode(1, -60.0f, 0.0f, 0.0f);
    const int32_t nGC = gTraffic.addNode(2,   0.0f, 0.0f, 0.0f);
    const int32_t nGE = gTraffic.addNode(3,  60.0f, 0.0f, 0.0f);
    const int32_t nGN = gTraffic.addNode(4,   0.0f, 0.0f, -60.0f);
    const int32_t nGS = gTraffic.addNode(5,   0.0f, 0.0f,  60.0f);
    gTraffic.addEdge(1, nGW, nGC, 0, 12.0f, 60.0f, {-60,0,0}, {-40,0,0}, {-20,0,0}, {0,0,0});
    gTraffic.addEdge(2, nGC, nGE, 0, 12.0f, 60.0f, {0,0,0}, {20,0,0}, {40,0,0}, {60,0,0});
    gTraffic.addEdge(3, nGN, nGC, 1, 10.0f, 60.0f, {0,0,-60}, {0,0,-40}, {0,0,-20}, {0,0,0});
    gTraffic.addEdge(4, nGC, nGS, 1, 10.0f, 60.0f, {0,0,0}, {0,0,20}, {0,0,40}, {0,0,60});

    // Elevated flyover directly above (0,0) at +6.5m with 3-way elevated T-junction
    const int32_t nFW = gTraffic.addNode(6, -60.0f, 0.0f, 0.0f);
    const int32_t nFC = gTraffic.addNode(7,   0.0f, 0.0f, 0.0f);
    const int32_t nFE = gTraffic.addNode(8,  60.0f, 0.0f, 0.0f);
    const int32_t nFN = gTraffic.addNode(9,   0.0f, 0.0f, -60.0f);
    gTraffic.setNodeElevation(nFW, 6.5f, 0);
    gTraffic.setNodeElevation(nFC, 6.5f, 0);
    gTraffic.setNodeElevation(nFE, 6.5f, 0);
    gTraffic.setNodeElevation(nFN, 6.5f, 0);
    const int32_t eFW = gTraffic.addEdge(5, nFW, nFC, 1, 10.0f, 60.0f, {-60,0,0}, {-40,0,0}, {-20,0,0}, {0,0,0});
    const int32_t eFE = gTraffic.addEdge(6, nFC, nFE, 1, 10.0f, 60.0f, {0,0,0}, {20,0,0}, {40,0,0}, {60,0,0});
    const int32_t eFN = gTraffic.addEdge(7, nFN, nFC, 1, 10.0f, 60.0f, {0,0,-60}, {0,0,-40}, {0,0,-20}, {0,0,0});
    gTraffic.setEdgeElevation(eFW, 6.5f, 6.5f);
    gTraffic.setEdgeElevation(eFE, 6.5f, 6.5f);
    gTraffic.setEdgeElevation(eFN, 6.5f, 6.5f);

    // Roundabout node check at 0m also disables APILL
    gTraffic.setNodeElevation(nGC, 0.0f, 1);
    check(!gTraffic.isSignalizedIntersectionNode(nFC) && !gTraffic.isSignalizedIntersectionNode(nGC),
          "v12.0 TrafficKernel disables APILL signals on elevated junctions and roundabouts");
    gTraffic.setNodeElevation(nGC, 0.0f, 0);
    check(gTraffic.isSignalizedIntersectionNode(nGC),
          "v12.0 TrafficKernel keeps APILL signals enabled on ground 4-way arterial junctions");

    gTraffic.rebuildAgents(2, nullptr);
    if (gTraffic.agentCount >= 2) {
        // Agent 0 on ground (Y ~ 0.1) stopped directly under nGC; Agent 1 on flyover (Y ~ 6.6) driving right across (0,0)
        gTraffic.agentEdgeIdx[0] = 0;
        gTraffic.agentDir[0] = 1;
        gTraffic.agentT[0] = 0.92f;
        gTraffic.agentCurSpeed[0] = 0.0f;

        gTraffic.agentEdgeIdx[1] = eFW;
        gTraffic.agentDir[1] = 1;
        gTraffic.agentT[1] = 0.85f;
        gTraffic.agentCurSpeed[1] = 9.0f;

        // Place ground player obstacle right under the flyover vehicle
        gTraffic.setPlayerObstacleEx(1, -4.0f, 0.1f, -2.0f, 1.0f, 0.0f, 0.0f, 2.2f, 0.9f);
        // Set pedestrian yield near (0,0) — elevated flyover must NOT brake for it
        gTraffic.clearPedestrianYields();
        gTraffic.addPedestrianYield(-4.0f, -2.0f);

        for (int32_t s = 0; s < 12; ++s) {
            gTraffic.step(0.05f, nullptr, false);
        }
        check(gTraffic.agentCurSpeed[1] > 4.0f && gTraffic.agentPosY[1] > 5.5f &&
              (gTraffic.agentFlags[1] & arscity::simulation::TRAFFIC_FLAG_YIELDING_PED) == 0,
              "v12.0 Flyover traffic passes freely above ground vehicles, ground player obstacle, and ground crosswalks");
        gTraffic.setPlayerObstacle(0, 0.0f, 0.0f, 0.0f);
        gTraffic.clearPedestrianYields();
    }

    // 3. Hillside ground road (pos.y == 6.0f, elevationOffset == 0.0f) MUST still yield to pedestrians
    gTraffic.resetRoadNetwork();
    const int32_t nHillA = gTraffic.addNode(1, -40.0f, 6.0f, 0.0f);
    const int32_t nHillB = gTraffic.addNode(2,  40.0f, 6.0f, 0.0f);
    gTraffic.setNodeElevation(nHillA, 0.0f, 0);
    gTraffic.setNodeElevation(nHillB, 0.0f, 0);
    const int32_t eHill = gTraffic.addEdge(1, nHillA, nHillB, 1, 10.0f, 80.0f, {-40,6,0}, {-13,6,0}, {13,6,0}, {40,6,0});
    gTraffic.setEdgeElevation(eHill, 0.0f, 0.0f);
    gTraffic.rebuildAgents(1, nullptr);
    if (gTraffic.agentCount >= 1) {
        gTraffic.agentEdgeIdx[0] = eHill;
        gTraffic.agentDir[0] = 1;
        gTraffic.agentT[0] = 0.92f; // ~6.4m before nHillB (40, 6, 0)
        gTraffic.agentCurSpeed[0] = 8.0f;
        gTraffic.step(0.016f, nullptr, false);
        const float px = gTraffic.agentPosX[0] + sinf_det(gTraffic.agentYaw[0]) * 2.5f;
        const float pz = gTraffic.agentPosZ[0] + cosf_det(gTraffic.agentYaw[0]) * 2.5f;
        gTraffic.clearPedestrianYields();
        gTraffic.addPedestrianYield(px, pz);
        gTraffic.step(0.05f, nullptr, false);
        check((gTraffic.agentFlags[0] & arscity::simulation::TRAFFIC_FLAG_YIELDING_PED) != 0 &&
              gTraffic.agentCurSpeed[0] < 8.0f,
              "v12.0 Hillside ground roads (pos.y=6m, elevationOffset=0) still yield to crosswalk pedestrians");
        gTraffic.clearPedestrianYields();
    }
}

void runAllTests() noexcept {
    gTestsRun = 0;
    gTestsFailed = 0;
    gFailMask = 0;
    testMathAndSpatialHash();
    testTerrainKernel();
    testTrafficAntiPileupAndScale500();
    testPedestrianArticulationAndScale1000();
    testPhase2PbrAnalysisAndZoning();
    testPhase3RoadsPhysicsLodAndAesthetics();
    testStage2RoadGradingAndBiomeFlora();
    testStage3RoadSpatialAndMeshBuffer();
    testStage4SerializerLotsAndMeshNormals();
    testV6FloodSignalsAndGathering();
    testV80ApillSignalsAbi560();
    testV120ElevatedTraffic3D();
    runV6GeometryTransitTests(check);
    runV6Wave2Tests(check);
    runV6Wave3Tests(check);
    runV6Wave4Tests(check);
    runV140KernelTests(check);
}

} // namespace

#if defined(__wasm__)
extern "C" {
__attribute__((export_name("run_all_cpp_tests")))
int32_t run_all_cpp_tests() {
    runAllTests();
    return gTestsFailed;
}

__attribute__((export_name("get_tests_run")))
int32_t get_tests_run() { return gTestsRun; }

__attribute__((export_name("get_tests_failed")))
int32_t get_tests_failed() { return gTestsFailed; }

__attribute__((export_name("get_fail_mask")))
uint32_t get_fail_mask() { return gFailMask; }
}
#else
int main() {
    runAllTests();
    std::printf("Arscity C++20 Native Core Tests: %d / %d passed.\n", gTestsRun - gTestsFailed, gTestsRun);
    return gTestsFailed == 0 ? 0 : 1;
}
#endif
