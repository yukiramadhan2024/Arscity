#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/buildings/InteriorGeometryKernel.hpp"
#include "core/buildings/FurnitureMeshKernel.hpp"
#include "core/buildings/TectonicComponentKernel.hpp"
#include "core/world/HydrologyMeshKernel.hpp"
#include "core/roads/StreetscapePropKernel.hpp"
#include "core/spatial/SpatialCullingBatchKernel.hpp"
#include "core/analysis/MicroclimateAcousticKernel.hpp"
#include "core/simulation/HydroRunoffStructuralKernel.hpp"

using namespace arscity::math;
using namespace arscity::buildings;
using namespace arscity::world;
using namespace arscity::roads;
using namespace arscity::spatial;
using namespace arscity::analysis;
using namespace arscity::simulation;

namespace {

inline bool finiteF(float v) noexcept {
    return (v == v) && (v > -1e30f) && (v < 1e30f);
}

bool checkFiniteVerts(const float* pos, int32_t vertCount) noexcept {
    if (vertCount <= 0) return false;
    for (int32_t i = 0; i < vertCount * 3; ++i) {
        if (!finiteF(pos[i])) return false;
    }
    return true;
}

void measureBounds(
    const float* pos,
    int32_t vertCount,
    float& minX, float& maxX,
    float& minY, float& maxY,
    float& minZ, float& maxZ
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

InteriorGeometryKernel gTInt;
FurnitureMeshKernel gTFurn;
TectonicComponentKernel gTTect;
HydrologyMeshKernel gTHydro;
StreetscapePropKernel gTProp;
SpatialCullingBatchKernel gTCull;
MicroclimateAcousticKernel gTMicro;
HydroRunoffStructuralKernel gTRunoff;

} // namespace

void runV6Wave2Tests(void (*checkFn)(bool, const char*)) {
    // =========================================================================
    // 1. InteriorGeometryKernel (Anti-Z-Fighting, Portals, Stairs, Slat Screen)
    // =========================================================================
    const int32_t shellIdx = gTInt.buildRoomShell(10.0f, 8.0f, 0.35f, 3.2f, 0.05f, 0.08f, 1);
    float x0, x1, y0, y1, z0, z1;
    measureBounds(gTInt.positions, gTInt.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(shellIdx > 100 && checkFiniteVerts(gTInt.positions, gTInt.outVertCount),
            "InteriorGeometryKernel room shell emits valid geometry with 0 NaN");
    checkFn(x0 >= -5.0f + 0.179f && x1 <= 5.0f - 0.179f && z0 >= -4.0f + 0.179f && z1 <= 4.0f - 0.179f,
            "InteriorGeometryKernel clamps wallInset strictly >= 0.18m per side against Z-fighting");
    checkFn(gTInt.rangeCount[0] > 0 && gTInt.rangeCount[1] > 0 && gTInt.rangeCount[2] > 0 && gTInt.rangeCount[3] > 0,
            "InteriorGeometryKernel populates floor, wall, ceiling & skirting sub-ranges");

    bool wallHasAO = false;
    for (int32_t v = 0; v < gTInt.outVertCount; ++v) {
        if (gTInt.positions[v * 3 + 1] < 0.42f && gTInt.colors[v * 3 + 0] < 0.88f) {
            wallHasAO = true;
            break;
        }
    }
    checkFn(wallHasAO, "InteriorGeometryKernel applies baseboard Contact AO shading");

    const int32_t solidPartIdx = gTInt.buildPartitionWallWithPortal(6.0f, 0.0f, 3.0f, 0.15f, 0.5f, 0.0f, 0.0f);
    checkFn(solidPartIdx == 72 && gTInt.rangeCount[1] == 36 && gTInt.rangeCount[3] == 36,
            "InteriorGeometryKernel solid partition wall batches wall + skirting into 2 meshes (72 indices)");

    const int32_t portalPartIdx = gTInt.buildPartitionWallWithPortal(6.0f, 0.0f, 3.0f, 0.15f, 0.5f, 1.0f, 2.2f);
    checkFn(portalPartIdx > 180 && gTInt.rangeCount[1] >= 108 && gTInt.rangeCount[3] >= 144,
            "InteriorGeometryKernel doorway portal splits wall slices, lintel, jambs & skirting");

    const int32_t stairStraight = gTInt.buildStaircaseFlight(1.1f, 3.2f, 3.4f, 0.0f, 14, 0);
    measureBounds(gTInt.positions, gTInt.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(stairStraight > 300 && gTInt.rangeCount[0] > 0 && gTInt.rangeCount[2] > 0 && gTInt.rangeCount[3] > 0 &&
            y1 > 4.0f && checkFiniteVerts(gTInt.positions, gTInt.outVertCount),
            "InteriorGeometryKernel straight staircase emits treads, stringers, balusters & handrail");

    const int32_t stairL = gTInt.buildStaircaseFlight(1.1f, 3.0f, 3.6f, 0.0f, 12, 1);
    checkFn(stairL > stairStraight - 200 && checkFiniteVerts(gTInt.positions, gTInt.outVertCount),
            "InteriorGeometryKernel L-shaped staircase adds upper landing apron cleanly");

    const int32_t slatIdx = gTInt.buildJapandiSlatDivider(2.4f, 2.8f, 0.0f, 14, 0.04f, 0.12f);
    checkFn(slatIdx == (14 + 2) * 36 && checkFiniteVerts(gTInt.positions, gTInt.outVertCount),
            "InteriorGeometryKernel Japandi slat divider emits 14 slats + 2 mortise rails (576 indices)");

    // =========================================================================
    // 2. FurnitureMeshKernel (All 12 Architectural Studio Archetypes Grounded Y=0)
    // =========================================================================
    for (int32_t a = 0; a < 12; ++a) {
        const int32_t idx = gTFurn.buildFurnitureArchetype(a, 1.8f, 1.2f, 1.1f);
        measureBounds(gTFurn.positions, gTFurn.outVertCount, x0, x1, y0, y1, z0, z1);
        checkFn(idx > 0 && checkFiniteVerts(gTFurn.positions, gTFurn.outVertCount) &&
                absf(y0) <= 1e-3f && (x1 - x0) > 0.05f && (y1 - y0) > 0.05f,
                "FurnitureMeshKernel archetype builds valid grounded (min.y == 0.0m) mesh");
    }

    gTFurn.buildFurnitureArchetype(1, 2.2f, 0.9f, 0.85f);
    checkFn(gTFurn.rangeCount[0] > 0 && gTFurn.rangeCount[1] > 0 && gTFurn.rangeCount[2] > 0,
            "FurnitureMeshKernel Sofa separates wood frame, cushion fabric & throw pillows");

    gTFurn.buildFurnitureArchetype(6, 2.4f, 1.0f, 0.92f);
    checkFn(gTFurn.rangeCount[0] > 0 && gTFurn.rangeCount[2] > 0,
            "FurnitureMeshKernel Kitchen Island builds wood carcass + stone counter + sink/faucet");

    // =========================================================================
    // 3. TectonicComponentKernel (Roster, Brise-Soleil, Plinth, Walkway, Mustaka)
    // =========================================================================
    const int32_t rosDia = gTTect.buildBreezeBlockRoster(4.0f, 3.0f, 0.25f, 6, 5, 0);
    const int32_t rosSq  = gTTect.buildBreezeBlockRoster(4.0f, 3.0f, 0.25f, 6, 5, 1);
    checkFn(rosDia > rosSq && checkFiniteVerts(gTTect.positions, gTTect.outVertCount),
            "TectonicComponentKernel breeze-block roster supports diagonal & cross lattice patterns");

    const int32_t bsIdx = gTTect.buildBriseSoleilCanopy(5.0f, 1.4f, 3.1f, 10, 0.45f);
    measureBounds(gTTect.positions, gTTect.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(bsIdx > 0 && z0 >= 0.09f && gTTect.rangeCount[1] > 0 && gTTect.rangeCount[2] > 0,
            "TectonicComponentKernel brise-soleil canopy maintains >= 0.09m forward facade clearance");

    const int32_t plIdx = gTTect.buildFoundationPlinthWithSteps(10.0f, 8.0f, 0.60f, 2.8f, 3);
    bool plinthHasAO = false;
    for (int32_t v = 0; v < gTTect.outVertCount; ++v) {
        if (gTTect.positions[v * 3 + 1] < 0.05f && gTTect.colors[v * 3 + 0] < 0.85f) {
            plinthHasAO = true;
            break;
        }
    }
    checkFn(plIdx == 4 * 36 && plinthHasAO && checkFiniteVerts(gTTect.positions, gTTect.outVertCount),
            "TectonicComponentKernel foundation plinth + 3 steps bakes bottom Contact AO");

    const int32_t wkIdx = gTTect.buildEntranceWalkway(1.4f, 9.0f, 0.06f, 0.75f);
    checkFn(wkIdx > 0 && gTTect.rangeCount[0] > 0 && gTTect.rangeCount[1] == 72,
            "TectonicComponentKernel modular entrance walkway emits stone pavers & side curbs");

    const int32_t mkIdx = gTTect.buildRoofTrussAndMustaka(9.0f, 3.0f, 3.5f, 4);
    measureBounds(gTTect.positions, gTTect.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(mkIdx > 0 && gTTect.rangeCount[1] > 0 && gTTect.rangeCount[2] > 0 && y1 > 7.0f,
            "TectonicComponentKernel Joglo roof truss & bronze Mustaka finial reach crown > 7.0m");

    // =========================================================================
    // 4. HydrologyMeshKernel (Spline River Ribbon + Radial Lake Disc)
    // =========================================================================
    gTHydro.resetControlPoints();
    gTHydro.addControlPoint(-60.0f, 0.0f, -40.0f, 12.0f);
    gTHydro.addControlPoint(-20.0f, 0.0f, -10.0f, 14.0f);
    gTHydro.addControlPoint( 20.0f, 0.0f,  15.0f, 16.0f);
    gTHydro.addControlPoint( 60.0f, 0.0f,  45.0f, 14.0f);
    const int32_t rivIdx = gTHydro.buildRiverRibbon(32, -0.35f, 1.8f, nullptr);
    checkFn(rivIdx > 400 && gTHydro.rangeCount[0] > 0 && gTHydro.rangeCount[1] > 0 && gTHydro.rangeCount[2] > 0 &&
            checkFiniteVerts(gTHydro.positions, gTHydro.outVertCount),
            "HydrologyMeshKernel Catmull-Rom river ribbon emits water, stone banks & coping shoulders");

    const int32_t lakeIdx = gTHydro.buildLakeWaterDisc(24.0f, 18.0f, 0.08f, 36, 4);
    measureBounds(gTHydro.positions, gTHydro.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(lakeIdx > 200 && absf(x1 - 24.0f) < 0.5f && absf(z1 - 18.0f) < 0.5f &&
            checkFiniteVerts(gTHydro.positions, gTHydro.outVertCount),
            "HydrologyMeshKernel radial lake water disc matches elliptical radii with shoreline rim");

    // =========================================================================
    // 5. StreetscapePropKernel (6 Prop Geometries + Corridor Sidewalk Solver)
    // =========================================================================
    for (int32_t pt = 0; pt <= 5; ++pt) {
        const int32_t pIdx = gTProp.buildPropGeometry(pt);
        measureBounds(gTProp.positions, gTProp.outVertCount, x0, x1, y0, y1, z0, z1);
        checkFn(pIdx > 0 && checkFiniteVerts(gTProp.positions, gTProp.outVertCount) && y0 >= -0.01f,
                "StreetscapePropKernel prop builds valid grounded geometry with 0 NaN");
    }

    gTProp.buildPropGeometry(PROP_STREETLAMP_POLE);
    measureBounds(gTProp.positions, gTProp.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(y0 >= -0.01f && y1 >= 5.20f && gTProp.rangeCount[0] > 0 && gTProp.rangeCount[1] == 36,
            "StreetscapePropKernel Malioboro lamp pole stands 5.28m with downward flat LED panel");

    for (int32_t s = 0; s < 50; ++s) {
        const float d = static_cast<float>(s) * 2.5f;
        gTProp.sampleX[s] = d;
        gTProp.sampleY[s] = 0.2f;
        gTProp.sampleZ[s] = 0.0f;
        gTProp.sampleNormX[s] = 0.0f;
        gTProp.sampleNormZ[s] = 1.0f;
        gTProp.sampleDist[s] = d;
        gTProp.sampleIsBridge[s] = (s >= 20 && s <= 26) ? 1 : 0; // bridge gap in middle
    }
    const int32_t placeCount = gTProp.solveCorridorPlacements(50, 5.2f, 18.0f, 8.0f, 8.0f, 0.16f, 1);
    bool noBridgeProp = true;
    for (int32_t i = 0; i < placeCount; ++i) {
        if (gTProp.outPlaceX[i] >= 50.0f && gTProp.outPlaceX[i] <= 65.0f) noBridgeProp = false;
        if (absf(absf(gTProp.outPlaceZ[i]) - 5.2f) > 0.01f) noBridgeProp = false;
    }
    checkFn(placeCount >= 6 && (placeCount % 2 == 0) && noBridgeProp,
            "StreetscapePropKernel corridor solver enforces bilateral offset & bridge exclusion");

    // =========================================================================
    // 6. SpatialCullingBatchKernel (Frustum Planes, TRS Composition & Hybrid Culling)
    // =========================================================================
    // Identity orthographic-like ViewProjection covering [-1, 1]^3
    for (int i = 0; i < 16; ++i) gTCull.viewProjMatrix[i] = 0.0f;
    gTCull.viewProjMatrix[0] = 0.01f;  // X in [-100, 100]
    gTCull.viewProjMatrix[5] = 0.01f;  // Y in [-100, 100]
    gTCull.viewProjMatrix[10] = -0.01f; // Z in [-100, 100]
    gTCull.viewProjMatrix[15] = 1.0f;
    gTCull.extractFrustumPlanes();

    // Item 0: at origin (inside), Item 1: far outside frustum (500, 0, 0), Item 2: behind near bypass (5, 0, 5)
    const float testPos[3][3] = {{0, 0, 0}, {500, 0, 0}, {5, 0, 5}};
    for (int i = 0; i < 3; ++i) {
        gTCull.posX[i] = testPos[i][0];
        gTCull.posY[i] = testPos[i][1];
        gTCull.posZ[i] = testPos[i][2];
        gTCull.yaw[i] = static_cast<float>(i) * 0.5f;
        gTCull.scaleXYZ[i * 3 + 0] = 1.5f;
        gTCull.scaleXYZ[i * 3 + 1] = 2.0f;
        gTCull.scaleXYZ[i * 3 + 2] = 1.5f;
        gTCull.radii[i] = 2.0f;
    }
    const int32_t visCnt = gTCull.composeTRSAndCullBatch(3, 0.0f, 0.0f, 0.0f, 800.0f, 20.0f, 2.0f);
    checkFn(visCnt == 2 && gTCull.outVisibleMask[0] == 1 && gTCull.outVisibleMask[1] == 0 && gTCull.outVisibleMask[2] == 1,
            "SpatialCullingBatchKernel SIMD128 culls outside frustum & keeps near-camera objects");
    checkFn(absf(gTCull.outMatrices[5] - 2.0f) < 1e-4f && absf(gTCull.outMatrices[16 + 12] - 500.0f) < 1e-3f,
            "SpatialCullingBatchKernel writes exact column-major TRS elements into instance buffer");

    gTCull.posX[0] = 10.0f; gTCull.posZ[0] = 0.0f;   // 10m away (<20m & <55m)
    gTCull.posX[1] = 40.0f; gTCull.posZ[1] = 0.0f;   // 40m away (>=20m frustum culled, <55m interior visible)
    gTCull.posX[2] = 120.0f; gTCull.posZ[2] = 0.0f;  // 120m away (exterior only visible)
    const int32_t intVisNormal = gTCull.classifyHybridBuildingVisibility(3, 0.0f, 0.0f, 55.0f, 20.0f, 0, -1);
    checkFn(intVisNormal == 2 && gTCull.outVisibleMask[2] == 1 && gTCull.outInteriorMask[2] == 0 &&
            gTCull.outFrustumCulledMask[0] == 0 && gTCull.outFrustumCulledMask[1] == 1,
            "SpatialCullingBatchKernel enforces v5.0 First-Person Hybrid Culling (<55m interior, <20m unculled)");
    const int32_t intVisXray = gTCull.classifyHybridBuildingVisibility(3, 0.0f, 0.0f, 55.0f, 20.0f, 1, -1);
    checkFn(intVisXray == 3 && gTCull.outInteriorMask[2] == 1,
            "SpatialCullingBatchKernel reveals all interiors when X-Ray mode is active");

    // =========================================================================
    // 7. MicroclimateAcousticKernel (Thermal, SNI Acoustics & Solar SVF)
    // =========================================================================
    gTMicro.resetAll();
    gTMicro.addBuilding(0.0f, 0.0f, 6.0f, 5.0f, 16.0f, 5, 0.0f, 3.0f, 1);    // hot urban tower + heavy glass
    gTMicro.addBuilding(180.0f, 0.0f, 5.0f, 5.0f, 6.0f, 1, 74.0f, 12.0f, 0); // distant shaded house + station noise
    gTMicro.addTree(180.0f, 3.0f, 1);
    gTMicro.addTree(178.0f, -2.0f, 0);
    gTMicro.addRiverPoint(180.0f, 6.0f);
    gTMicro.addRoadSegment(0.0f, 8.0f, 20.0f, 76.0f); // busy arterial right next to building 0

    gTMicro.queryX[0] = 0.0f;   gTMicro.queryZ[0] = 0.0f;   // urban hot spot
    gTMicro.queryX[1] = 180.0f; gTMicro.queryZ[1] = 2.0f;   // tree + river cool spot
    const int32_t thCount = gTMicro.evaluateThermalPoints(2, 28.0f, 0.35f, 1.5f, 1.8f, 25.0f, 18.0f, 35.0f);
    checkFn(thCount == 2 && gTMicro.outTempC[0] > 29.0f && gTMicro.outGrassHex[0] == 0xd97706 &&
            gTMicro.outTempC[1] < 27.0f && gTMicro.outGrassHex[1] == 0x22c55e,
            "MicroclimateAcousticKernel differentiates urban heat island (>29C amber) vs river/tree park (<27C green)");

    const int32_t sniCompliant = gTMicro.evaluateBuildingAcoustics(0.0f);
    checkFn(sniCompliant == 1 && gTMicro.outReceivedNoiseDba[0] > 60.0f && gTMicro.outSniCompliant[0] == 0 &&
            gTMicro.outSniCompliant[1] == 1 && gTMicro.outGsbAttenDba[1] == 8.0f && gTMicro.outTreeBufferDba[1] > 2.0f,
            "MicroclimateAcousticKernel computes SNI 03-6386 arterial noise vs GSB+bamboo setback attenuation");

    const int32_t avgSolarMorning = gTMicro.evaluateSolarIrradiance(8.0f);
    const int32_t avgSolarNoon = gTMicro.evaluateSolarIrradiance(12.0f);
    checkFn(avgSolarNoon > avgSolarMorning && avgSolarNoon > 500 &&
            gTMicro.outSolarDirectRatio[0] > 0.8f && gTMicro.outSkyViewFactor[0] > 0.5f,
            "MicroclimateAcousticKernel computes diurnal solar irradiance & hemispherical Sky View Factor");

    // =========================================================================
    // 8. HydroRunoffStructuralKernel (Stormwater Low-KDH Puddles + SNI Structural)
    // =========================================================================
    gTRunoff.resetRunoff();
    gTRunoff.addLot(0.0f, 0.0f, 10.0f, 10.0f, 92.0f, 8.0f, 0, 0, 0.0f);  // Concrete low-KDH < 15% lot
    gTRunoff.addLot(50.0f, 0.0f, 10.0f, 10.0f, 40.0f, 45.0f, 2, 4, 0.0f); // Green KDH 45% + wells & pond
    gTRunoff.addMitigationItem(55.0f, 5.0f, 0);                            // Retention pond nearby

    const int32_t puddles = gTRunoff.evaluateLotsRunoff(120.0f, 0.90f);
    checkFn(puddles == 1 && gTRunoff.outLotPuddleIntensity[0] > 0.4f && gTRunoff.outLotPuddleIntensity[1] == 0.0f &&
            gTRunoff.outLotFloodDepthCm[0] > gTRunoff.outLotFloodDepthCm[1],
            "HydroRunoffStructuralKernel flags low-KDH (<15%) extreme rain puddles & rewards blue-green mitigation");

    // Verify dry-weather clear state produces zero puddles regardless of KDH
    const int32_t dryPuddles = gTRunoff.evaluateLotsRunoff(60.0f, 0.0f);
    checkFn(dryPuddles == 0 && gTRunoff.outLotPuddleIntensity[0] == 0.0f,
            "HydroRunoffStructuralKernel clears all puddle visuals when wetnessFactor == 0");

    gTRunoff.resetStructural();
    gTRunoff.addStructuralBuilding(6.0f, 6.0f, 2, 3.2f, 1.0f, 1, 0, 0);
    gTRunoff.addStructuralBuilding(18.0f, 4.0f, 8, 3.6f, 2.2f, 0, 1, 1);
    const int32_t avgScore = gTRunoff.evaluateStructuralAndCost(6.0f, 3.0f, 4.0f, 1.5f);
    checkFn(gTRunoff.outStructScore[0] == 100 && gTRunoff.outStructFlags[0] == 0 &&
            gTRunoff.outStructScore[1] <= 30 &&
            (gTRunoff.outStructFlags[1] & STRUCT_FLAG_SOFT_STORY) != 0 &&
            (gTRunoff.outStructFlags[1] & STRUCT_FLAG_IRREGULAR_PLAN) != 0 &&
            (gTRunoff.outStructFlags[1] & STRUCT_FLAG_EXCESSIVE_SPAN) != 0 &&
            (gTRunoff.outStructFlags[1] & STRUCT_FLAG_EXCESSIVE_CANTILEVER) != 0 &&
            avgScore > 40 && gTRunoff.outCostMillionsIdr[1] > gTRunoff.outCostMillionsIdr[0],
            "HydroRunoffStructuralKernel enforces SNI 2847/1726 seismic flags & scales IDR construction cost");

    // Additional per-flag isolation checks (extreme slenderness & deep vs shallow foundation)
    gTRunoff.resetStructural();
    gTRunoff.addStructuralBuilding(4.0f, 4.0f, 7, 3.5f, 1.0f, 0, 0, 0); // slender 27m / 4m = 6.75 > 4.0
    gTRunoff.addStructuralBuilding(5.0f, 5.0f, 2, 3.0f, 0.8f, 0, 0, 1); // shallow waterlogged
    gTRunoff.evaluateStructuralAndCost(6.0f, 3.0f, 4.0f, 1.5f);
    checkFn((gTRunoff.outStructFlags[0] & STRUCT_FLAG_EXTREME_SLENDERNESS) != 0 && gTRunoff.outFoundationDepthM[0] >= 6.0f,
            "HydroRunoffStructuralKernel flags extreme slenderness & assigns deep bore piles for 7 floors");
    checkFn((gTRunoff.outStructFlags[1] & STRUCT_FLAG_GROUNDWATER_SAT) != 0 && gTRunoff.outStructScore[1] == 85,
            "HydroRunoffStructuralKernel flags waterlogged shallow foundation risk (-15 pts)");

    // Additional boundary & regression stress assertions across Wave 2 kernels
    for (int32_t s = 0; s < 16; ++s) {
        const float wDim = 5.0f + static_cast<float>(s % 4) * 2.5f;
        const float hDim = 2.8f + static_cast<float>(s % 3) * 0.4f;
        const int32_t rsIdx = gTInt.buildRoomShell(wDim, wDim * 0.9f, 0.0f, hDim, 0.22f, 0.08f, (s & 1));
        checkFn(rsIdx > 0 && checkFiniteVerts(gTInt.positions, gTInt.outVertCount),
                "InteriorGeometryKernel scales parametrically across 16 room configurations with 0 NaN");
    }
}
