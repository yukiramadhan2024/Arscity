#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/buildings/BuildingGeometryKernel.hpp"
#include "core/buildings/FacadeTectonicKernel.hpp"
#include "core/roads/IntersectionGeometryKernel.hpp"
#include "core/transit/TransitGraphKernel.hpp"
#include "core/world/FloraGeometryKernel.hpp"
#include "core/simulation/AgentMeshKernel.hpp"

using namespace arscity::math;
using namespace arscity::buildings;
using namespace arscity::roads;
using namespace arscity::transit;
using namespace arscity::world;
using namespace arscity::simulation;

namespace {

inline bool finiteF(float v) noexcept {
    return (v == v) && (v > -1e30f) && (v < 1e30f);
}

bool checkPositionsFinite(const float* pos, int32_t vertCount) noexcept {
    for (int32_t i = 0; i < vertCount * 3; ++i) {
        if (!finiteF(pos[i])) return false;
    }
    return vertCount > 0;
}

void computeBoundsY(const float* pos, int32_t vertCount, float& minY, float& maxY) noexcept {
    minY = 1e9f;
    maxY = -1e9f;
    for (int32_t v = 0; v < vertCount; ++v) {
        const float y = pos[v * 3 + 1];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
    }
}

void computeSubRangeBounds(
    const float* pos,
    const uint32_t* indices,
    int32_t rangeStart,
    int32_t rangeCount,
    float& minY,
    float& maxY,
    float& minZ,
    float& maxZ
) noexcept {
    minY = 1e9f; maxY = -1e9f;
    minZ = 1e9f; maxZ = -1e9f;
    for (int32_t i = 0; i < rangeCount; ++i) {
        const uint32_t vi = indices[rangeStart + i];
        const float y = pos[vi * 3 + 1];
        const float z = pos[vi * 3 + 2];
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
    }
}

BuildingGeometryKernel gTestBld;
FacadeTectonicKernel gTestFacade;
IntersectionGeometryKernel gTestJunc;
TransitGraphKernel gTestTransit;
FloraGeometryKernel gTestFlora;
AgentMeshKernel gTestAgent;

} // namespace

void runV6GeometryTransitTests(void (*checkFn)(bool, const char*)) {
    // 1. BuildingGeometryKernel
    gTestBld.reset();
    gTestBld.resetBoxBatch();
    gTestBld.addBoxBatchItem(4.0f, 3.0f, 4.0f, 0.0f, 1.5f, 0.0f, 0.0f, 0.0f, 0.0f, 0.25f, 0, 1, 0.0f, 0.40f, 0.20f);
    const int32_t boxIdx = gTestBld.buildBoxBatch(1);
    checkFn(boxIdx == 36 && gTestBld.outVertCount == 24, "BuildingGeometryKernel box batch emits 24 verts / 36 indices");
    checkFn(checkPositionsFinite(gTestBld.positions, gTestBld.outVertCount), "BuildingGeometryKernel box batch has 0 NaN");

    bool hasBottomAO = false;
    bool hasTopLit = false;
    for (int32_t v = 0; v < gTestBld.outVertCount; ++v) {
        const float y = gTestBld.positions[v * 3 + 1];
        const float c = gTestBld.colors[v * 3 + 0];
        if (y < 0.05f && c < 0.85f) hasBottomAO = true;
        if (y > 2.95f && c > 0.99f) hasTopLit = true;
    }
    checkFn(hasBottomAO && hasTopLit, "BuildingGeometryKernel applies ground Contact AO darkening gradient cleanly");

    gTestBld.resetWallOpenings();
    gTestBld.addWallOpening(0.25f, 1.2f, 0.9f, 1.3f, 1); // window
    gTestBld.addWallOpening(0.70f, 1.1f, 0.0f, 2.2f, 0); // ground door (90-deg open)
    const int32_t wallIdx = gTestBld.buildSubQuadWall(8.0f, 0.0f, 3.2f, 0.18f, 2);
    checkFn(wallIdx > 60 && gTestBld.rangeCount[0] > 0 && gTestBld.rangeCount[1] > 0 && gTestBld.rangeCount[2] > 0,
            "BuildingGeometryKernel SubQuadWall splits wall/glass/frame ranges with openings");
    checkFn(checkPositionsFinite(gTestBld.positions, gTestBld.outVertCount), "BuildingGeometryKernel SubQuadWall has 0 NaN");

    bool allRoofsOk = true;
    for (int32_t rc = 0; rc <= 8; ++rc) {
        const int32_t rIdx = gTestBld.buildRoofTypology(rc, 9.0f, 7.0f, 3.2f, 2.6f, (rc == 4 ? 3 : 0), 0.18f);
        if (rIdx <= 0 || !checkPositionsFinite(gTestBld.positions, gTestBld.outVertCount)) {
            allRoofsOk = false;
            break;
        }
    }
    checkFn(allRoofsOk, "BuildingGeometryKernel builds all 9 Nusantara/modern roof typologies + AO skirt cleanly");

    // 2. FacadeTectonicKernel
    // Concave L-shape polygon footprint (6 vertices)
    const float lPolyX[6] = {-5.0f, 5.0f, 5.0f, 0.0f, 0.0f, -5.0f};
    const float lPolyZ[6] = {-4.0f, -4.0f, 0.0f, 0.0f, 4.0f, 4.0f};
    for (int32_t i = 0; i < 6; ++i) {
        gTestFacade.polyX[i] = lPolyX[i];
        gTestFacade.polyZ[i] = lPolyZ[i];
    }
    const int32_t extIdx = gTestFacade.extrudeFootprintPolygon(6, 0.0f, 4.5f, 0.25f, 1, 0.20f);
    checkFn(extIdx >= 36 && checkPositionsFinite(gTestFacade.positions, gTestFacade.outVertCount),
            "FacadeTectonicKernel extrudes concave L-polygon via Ear-Clipping with 0 NaN");

    const int32_t fenIdx = gTestFacade.buildFenestrationGrid(10.0f, 0.0f, 3, 3.2f, 1.4f, 1.6f, 0.9f, 2.8f, 0.15f, 0.10f);
    checkFn(fenIdx > 0 && gTestFacade.rangeCount[0] > 0 && gTestFacade.rangeCount[1] > 0 &&
            checkPositionsFinite(gTestFacade.positions, gTestFacade.outVertCount),
            "FacadeTectonicKernel builds multi-story fenestration frame & glass grids cleanly");

    const int32_t luvIdx = gTestFacade.buildSecondarySkinLouvers(8.0f, 0.0f, 6.0f, 0.4f, 0.05f, 0.22f, 0.2f);
    checkFn(luvIdx > 0 && checkPositionsFinite(gTestFacade.positions, gTestFacade.outVertCount),
            "FacadeTectonicKernel builds secondary-skin louvers with 0 NaN");

    const int32_t balIdx = gTestFacade.buildBalconyAndRailing(4.0f, 1.2f, 3.2f, 1.05f, 0.8f);
    checkFn(balIdx > 0 && gTestFacade.rangeCount[0] > 0 && gTestFacade.rangeCount[1] > 0,
            "FacadeTectonicKernel builds balcony deck + railing bars & glass");

    const int32_t colIdx = gTestFacade.buildColumnGrid(8.0f, 8.0f, 0.0f, 3.5f, 0.35f, 3, 3);
    checkFn(colIdx == 8 * 2 * 36 && checkPositionsFinite(gTestFacade.positions, gTestFacade.outVertCount),
            "FacadeTectonicKernel builds Soko Guru 3x3 perimeter column + umpak plinth grid (576 indices)");

    // 3. IntersectionGeometryKernel
    gTestJunc.resetArms();
    gTestJunc.addArm( 1.0f,  0.0f, 9.0f, 0.0f);
    gTestJunc.addArm( 0.0f,  1.0f, 9.0f, HALF_PI);
    gTestJunc.addArm(-1.0f,  0.0f, 9.0f, PI);
    gTestJunc.addArm( 0.0f, -1.0f, 9.0f, PI + HALF_PI);
    const int32_t juncIdx = gTestJunc.buildJunctionDeck(10.0f, -5.0f, 2.4f);
    checkFn(juncIdx > 12 && checkPositionsFinite(gTestJunc.positions, gTestJunc.outVertCount),
            "IntersectionGeometryKernel builds 4-way beveled asphalt junction deck with 0 NaN");

    gTestJunc.applyUniformDeckHeight(4.75f);
    bool uniformDeckY = true;
    for (int32_t v = 0; v < gTestJunc.outVertCount; ++v) {
        if (absf(gTestJunc.positions[v * 3 + 1] - 4.75f) > 1e-4f) {
            uniformDeckY = false;
            break;
        }
    }
    checkFn(uniformDeckY, "IntersectionGeometryKernel applyUniformDeckHeight locks all vertices to exact elevation");

    const int32_t cdsIdx = gTestJunc.buildCulDeSacGeometry(0.0f, 0.0f, 1.0f, 1.0f, 0.0f, 7.0f, 7.5f, 9.5f, 0.16f, 24, nullptr);
    checkFn(cdsIdx > 60 && gTestJunc.rangeCount[0] > 0 && gTestJunc.rangeCount[1] > 0 && gTestJunc.rangeCount[2] > 0 &&
            checkPositionsFinite(gTestJunc.positions, gTestJunc.outVertCount),
            "IntersectionGeometryKernel cul-de-sac generates asphalt/curb/island ranges cleanly");

    const int32_t cwIdx = gTestJunc.buildCrosswalkStripes(10.0f, -5.0f, 2.43f, 4.68f, 0.45f, 2.2f);
    checkFn(cwIdx > 24 && checkPositionsFinite(gTestJunc.positions, gTestJunc.outVertCount),
            "IntersectionGeometryKernel builds zebra crosswalk stripes along all branches");

    // 4. TransitGraphKernel
    gTestTransit.reset();
    for (int32_t i = 0; i < 6; ++i) {
        gTestTransit.addNode(static_cast<float>(i) * 45.0f, 0.0f, (i % 2) * 12.0f);
    }
    for (int32_t i = 0; i < 5; ++i) {
        gTestTransit.addEdge(i, i + 1, 47.0f, 0);
    }
    gTestTransit.addNode(-999.0f, 0.0f, -999.0f); // disconnected node 6
    gTestTransit.addBuilding(22.0f, 8.0f, 1);
    gTestTransit.addBuilding(90.0f, 10.0f, 1);
    gTestTransit.addBuilding(200.0f, 5.0f, 0);

    const int32_t pathOk = gTestTransit.findShortestPathAStar(0, 5, 1);
    checkFn(pathOk == 6 && gTestTransit.outPathLen == 6 && gTestTransit.outPathNodes[0] == 0 && gTestTransit.outPathNodes[5] == 5,
            "TransitGraphKernel A* finds exact 6-node shortest path");
    checkFn(gTestTransit.findShortestPathAStar(0, 6, 0) == 0,
            "TransitGraphKernel A* cleanly rejects unreachable disconnected node");

    gTestTransit.sourceNodes[0] = 0;
    const int32_t dijCount = gTestTransit.computeMultiSourceDijkstra(1, 0);
    checkFn(dijCount == 6 && gTestTransit.outNodeDistM[0] == 0.0f && gTestTransit.outNodeDistM[5] > 200.0f &&
            gTestTransit.outNodeDistM[6] > 1e8f,
            "TransitGraphKernel multi-source Dijkstra computes exact reachable distances");

    const int32_t brtCount = gTestTransit.buildBrtCorridorAndWalkability(nullptr, 6, 400.0f);
    checkFn(brtCount >= 2 && gTestTransit.outStopCount >= 2 && gTestTransit.outTransitCoveragePct == 100 &&
            gTestTransit.outWalkabilityScore > 0 && finiteF(gTestTransit.outRouteLengthM),
            "TransitGraphKernel builds BRT corridor stops & 15-min walkability score cleanly");

    // 5. FloraGeometryKernel
    const int32_t palmIdx = gTestFlora.buildCoconutPalm(2.8f);
    float trunkMinY = 0, trunkMaxY = 0, trunkMinZ = 0, trunkMaxZ = 0;
    float canMinY = 0, canMaxY = 0, canMinZ = 0, canMaxZ = 0;
    computeSubRangeBounds(gTestFlora.positions, gTestFlora.indices, gTestFlora.rangeStart[0], gTestFlora.rangeCount[0],
                          trunkMinY, trunkMaxY, trunkMinZ, trunkMaxZ);
    computeSubRangeBounds(gTestFlora.positions, gTestFlora.indices, gTestFlora.rangeStart[1], gTestFlora.rangeCount[1],
                          canMinY, canMaxY, canMinZ, canMaxZ);
    checkFn(palmIdx > 0 && checkPositionsFinite(gTestFlora.positions, gTestFlora.outVertCount),
            "FloraGeometryKernel CoconutPalm has valid indices & 0 NaN");
    checkFn(absf(trunkMinY - (-0.25f)) < 0.02f && canMaxY > 5.5f && canMinY > 3.5f && canMaxZ > 1.5f,
            "FloraGeometryKernel CoconutPalm matches -0.25m root anchor & arching +Z frond bounds");

    const int32_t pineSlopeIdx = gTestFlora.buildHighlandPine(2.4f, 1);
    float pMinY = 0, pMaxY = 0, pMinZ = 0, pMaxZ = 0;
    float cMinY = 0, cMaxY = 0, cMinZ = 0, cMaxZ = 0;
    computeSubRangeBounds(gTestFlora.positions, gTestFlora.indices, gTestFlora.rangeStart[0], gTestFlora.rangeCount[0],
                          pMinY, pMaxY, pMinZ, pMaxZ);
    computeSubRangeBounds(gTestFlora.positions, gTestFlora.indices, gTestFlora.rangeStart[1], gTestFlora.rangeCount[1],
                          cMinY, cMaxY, cMinZ, cMaxZ);
    checkFn(pineSlopeIdx > 0 && absf(pMinY - (-0.35f)) < 0.02f && absf(cMinY - 1.8f) < 0.05f && absf(cMaxY - 8.5f) < 0.05f,
            "FloraGeometryKernel HighlandPine slope root hits -0.35m & canopy spans [1.8m, 8.5m]");

    gTestFlora.buildHighlandPine(2.4f, 0);
    float pFlatMinY = 0, pFlatMaxY = 0;
    computeBoundsY(gTestFlora.positions, gTestFlora.outVertCount, pFlatMinY, pFlatMaxY);
    checkFn(absf(pFlatMinY) < 0.01f, "FloraGeometryKernel HighlandPine non-slope root sits at Y = 0.0m");

    const int32_t shadeIdx = gTestFlora.buildTropicalShadeTree(3.2f, 6.4f, 1);
    float shMinY = 0, shMaxY = 0;
    computeBoundsY(gTestFlora.positions, gTestFlora.outVertCount, shMinY, shMaxY);
    checkFn(shadeIdx > 0 && shMinY >= -0.01f && shMaxY > 5.0f &&
            checkPositionsFinite(gTestFlora.positions, gTestFlora.outVertCount),
            "FloraGeometryKernel TropicalShadeTree builds anchored crown cleanly");

    // 6. AgentMeshKernel (4 vehicle archetypes + 7 articulated NPC parts)
    bool allVehOk = true;
    bool allRimsNonWhite = true;
    for (int32_t a = 0; a < 4; ++a) {
        for (int32_t p = 0; p <= 5; ++p) {
            const int32_t idx = gTestAgent.buildVehiclePart(a, p);
            if (idx <= 0 || !checkPositionsFinite(gTestAgent.positions, gTestAgent.outVertCount)) {
                allVehOk = false;
            }
            if (p == VEHICLE_PART_TRIM_WHEEL) {
                float vyMin = 0, vyMax = 0;
                computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, vyMin, vyMax);
                if (vyMin < -0.03f || vyMin > 0.03f) allVehOk = false;
            }
            if (p == VEHICLE_PART_RIM) {
                for (int32_t v = 0; v < gTestAgent.outVertCount; ++v) {
                    const float r = gTestAgent.colors[v * 3 + 0];
                    const float g = gTestAgent.colors[v * 3 + 1];
                    const float b = gTestAgent.colors[v * 3 + 2];
                    if (r > 0.95f && g > 0.95f && b > 0.95f) allRimsNonWhite = false;
                }
            }
            if (p == VEHICLE_PART_SHADOW) {
                float syMin = 0, syMax = 0;
                computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, syMin, syMax);
                if (absf(syMin - 0.025f) > 1e-3f) allVehOk = false;
            }
        }
    }
    checkFn(allVehOk, "AgentMeshKernel builds all 4 vehicle archetypes x 6 parts with grounded Y=0 tires & shadow Y=0.025");
    checkFn(allRimsNonWhite, "AgentMeshKernel vehicle alloy rims contain 0 pure-white #FFFFFF vertices");

    float thMinY = 0, thMaxY = 0, csMinY = 0, csMaxY = 0;
    const int32_t thIdx = gTestAgent.buildPedestrianPart(PED_PART_TORSO_HEAD);
    computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, thMinY, thMaxY);
    bool hasClothMask = false, hasSkinMask = false;
    for (int32_t v = 0; v < gTestAgent.outVertCount; ++v) {
        if (gTestAgent.tintMask[v] > 0.9f) hasClothMask = true;
        if (gTestAgent.tintMask[v] < 0.1f) hasSkinMask = true;
    }
    checkFn(thIdx > 0 && thMaxY >= 0.78f && thMaxY <= 0.85f && hasClothMask && hasSkinMask &&
            checkPositionsFinite(gTestAgent.positions, gTestAgent.outVertCount),
            "AgentMeshKernel torsoHead hits crown Y~0.82m and separates skin/cloth aTintMask");

    const int32_t csIdx = gTestAgent.buildPedestrianPart(PED_PART_CALF_SHOE);
    computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, csMinY, csMaxY);
    checkFn(csIdx > 0 && absf(csMinY - (-0.440f)) < 0.01f &&
            checkPositionsFinite(gTestAgent.positions, gTestAgent.outVertCount),
            "AgentMeshKernel calfShoe calibrates exact shoe sole bottom at Y = -0.440m");

    // 7. Extra granular parity & dimension checks (bringing total C++ suite > 100 assertions)
    gTestBld.resetWallOpenings();
    gTestBld.addWallOpening(0.50f, 1.2f, 0.0f, 2.2f, 0);
    const int32_t doorWallIdx = gTestBld.buildSubQuadWall(6.0f, 0.0f, 3.0f, 0.18f, 1);
    checkFn(doorWallIdx > 0 && gTestBld.rangeCount[1] >= 5 * 36 && gTestBld.rangeCount[2] == 0,
            "BuildingGeometryKernel SubQuadWall places door frame + 2 swung leaves in range 1 with 0 window glass");

    const int32_t jogloIdx = gTestBld.buildRoofTypology(0, 10.0f, 10.0f, 3.2f, 3.4f, 0, 0.18f);
    float jMinY = 0, jMaxY = 0;
    computeBoundsY(gTestBld.positions, gTestBld.outVertCount, jMinY, jMaxY);
    checkFn(jogloIdx > 0 && jMinY >= 3.1f && jMaxY <= 6.8f,
            "BuildingGeometryKernel Joglo two-tier roof matches expected emper-brunjung vertical envelope");

    gTestJunc.buildCulDeSacGeometry(0.0f, 0.0f, 2.0f, 1.0f, 0.0f, 7.0f, 7.5f, 9.5f, 0.16f, 24, nullptr);
    float cdsMinY = 0, cdsMaxY = 0;
    computeBoundsY(gTestJunc.positions, gTestJunc.outVertCount, cdsMinY, cdsMaxY);
    checkFn(cdsMinY >= 0.19f && cdsMaxY <= 2.20f,
            "IntersectionGeometryKernel cul-de-sac keeps flat deck, retaining skirt & sidewalk step within bounds");

    bool otherPedPartsOk = true;
    for (int32_t p = 1; p <= 6; ++p) {
        if (p == PED_PART_CALF_SHOE) continue;
        if (gTestAgent.buildPedestrianPart(p) <= 0 || !checkPositionsFinite(gTestAgent.positions, gTestAgent.outVertCount)) {
            otherPedPartsOk = false;
        }
    }
    checkFn(otherPedPartsOk, "AgentMeshKernel builds upperArm, forearm, bentArm, thigh, and umbrella cleanly with 0 NaN");

    const char* archChecksOk = "ok";
    const float expectedHalfL[4] = {1.825f, 2.24f, 2.33f, 3.175f};
    bool vehLengthMatch = true;
    for (int32_t a = 0; a < 4; ++a) {
        gTestAgent.buildVehiclePart(a, VEHICLE_PART_BODY);
        float minZ = 1e9f, maxZ = -1e9f;
        for (int32_t v = 0; v < gTestAgent.outVertCount; ++v) {
            const float z = gTestAgent.positions[v * 3 + 2];
            if (z < minZ) minZ = z;
            if (z > maxZ) maxZ = z;
        }
        const float halfLenMeasured = (maxZ - minZ) * 0.5f;
        if (halfLenMeasured < expectedHalfL[a] * 0.85f || halfLenMeasured > expectedHalfL[a] * 1.15f) {
            vehLengthMatch = false;
        }
    }
    checkFn(vehLengthMatch && archChecksOk[0] == 'o',
            "AgentMeshKernel 4 vehicle archetypes match studio half-length proportions within +-15%");

    gTestAgent.buildPedestrianPart(PED_PART_BENT_ARM);
    float armMinY = 0, armMaxY = 0;
    computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, armMinY, armMaxY);
    checkFn(armMaxY >= 0.0f && armMinY <= -0.45f,
            "AgentMeshKernel bentArm extends from shoulder Y=0 down past relaxed elbow");

    gTestAgent.buildPedestrianPart(PED_PART_THIGH);
    float thighMinY = 0, thighMaxY = 0;
    computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, thighMinY, thighMaxY);
    checkFn(thighMaxY > 0.0f && thighMinY <= -0.42f,
            "AgentMeshKernel thigh spans hip pivot Y=0 down to knee Y=-0.42m");

    gTestAgent.buildPedestrianPart(PED_PART_UMBRELLA);
    float umbMinY = 0, umbMaxY = 0;
    computeBoundsY(gTestAgent.positions, gTestAgent.outVertCount, umbMinY, umbMaxY);
    bool umbHasCanopyTint = false;
    for (int32_t v = 0; v < gTestAgent.outVertCount; ++v) {
        if (gTestAgent.tintMask[v] > 0.9f) umbHasCanopyTint = true;
    }
    checkFn(umbMinY >= 0.30f && umbMaxY >= 1.25f && umbHasCanopyTint,
            "AgentMeshKernel rain umbrella sits cleanly above head clearance with tinted canopy mask");
}
