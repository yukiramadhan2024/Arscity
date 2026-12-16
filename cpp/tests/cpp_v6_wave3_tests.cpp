#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/buildings/PrefabArchetypeKernel.hpp"
#include "core/buildings/CustomCadGeometryKernel.hpp"
#include "core/world/PlacemakingPropKernel.hpp"
#include "core/zoning/DistrictSubdivisionKernel.hpp"
#include "core/roads/BridgeViaductMeshKernel.hpp"
#include "core/world/AtmosphereWeatherKernel.hpp"
#include "core/terrain/TerrainKernel.hpp"

using namespace arscity::math;
using namespace arscity::buildings;
using namespace arscity::world;
using namespace arscity::zoning;
using namespace arscity::roads;
using namespace arscity::terrain;

namespace {

inline bool finite3(float v) noexcept {
    return (v == v) && (v > -1e30f) && (v < 1e30f);
}

bool checkFinitePos3(const float* pos, int32_t vertCount) noexcept {
    if (vertCount <= 0) return false;
    for (int32_t i = 0; i < vertCount * 3; ++i) {
        if (!finite3(pos[i])) return false;
    }
    return true;
}

bool checkFiniteNormUV3(const float* norm, const float* uv, int32_t vertCount) noexcept {
    if (vertCount <= 0) return false;
    for (int32_t v = 0; v < vertCount; ++v) {
        const float nx = norm[v * 3 + 0];
        const float ny = norm[v * 3 + 1];
        const float nz = norm[v * 3 + 2];
        const float len2 = nx * nx + ny * ny + nz * nz;
        if (!finite3(len2) || len2 < 0.85f || len2 > 1.15f) return false;
        if (!finite3(uv[v * 2 + 0]) || !finite3(uv[v * 2 + 1])) return false;
    }
    return true;
}

bool checkIndicesInRange3(const uint32_t* indices, int32_t indexCount, int32_t vertCount) noexcept {
    if (indexCount <= 0 || (indexCount % 3) != 0) return false;
    for (int32_t i = 0; i < indexCount; ++i) {
        if (static_cast<int32_t>(indices[i]) >= vertCount) return false;
    }
    return true;
}

void measureBounds3(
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
        if (x < minX) minX = x;
        if (x > maxX) maxX = x;
        if (y < minY) minY = y;
        if (y > maxY) maxY = y;
        if (z < minZ) minZ = z;
        if (z > maxZ) maxZ = z;
    }
}

PrefabArchetypeKernel gW3Prefab;
CustomCadGeometryKernel gW3Cad;
PlacemakingPropKernel gW3Place;
DistrictSubdivisionKernel gW3Subdiv;
BridgeViaductMeshKernel gW3Bridge;
AtmosphereWeatherKernel gW3Atmo;
TerrainKernel gW3Terrain;

void testPrefabArchetypes(void (*checkFn)(bool, const char*)) noexcept {
    for (int32_t code = 0; code < 10; ++code) {
        const int32_t floors = (code == PREFAB_MENARA_APARTEMEN) ? 6 : 2;
        const int32_t idx = gW3Prefab.buildPrefabArchetype(code, 10.0f, 8.0f, floors, 3.2f);
        float x0, x1, y0, y1, z0, z1;
        measureBounds3(gW3Prefab.positions, gW3Prefab.outVertCount, x0, x1, y0, y1, z0, z1);

        const bool validPos = checkFinitePos3(gW3Prefab.positions, gW3Prefab.outVertCount);
        const bool validNU = checkFiniteNormUV3(gW3Prefab.normals, gW3Prefab.uvs, gW3Prefab.outVertCount);
        const bool validIdx = checkIndicesInRange3(gW3Prefab.indices, idx, gW3Prefab.outVertCount);

        checkFn(idx > 24 && validPos && validNU && validIdx,
                "PrefabArchetypeKernel builds valid finite mesh for every Nusantara/modern archetype");
        checkFn(y0 >= -0.02f && y0 <= 0.02f && y1 >= static_cast<float>(floors) * 3.0f,
                "PrefabArchetypeKernel plinth rests on Y=0 and rises cleanly with floors*floorH");
        checkFn(gW3Prefab.rangeCount[0] > 0 && gW3Prefab.rangeCount[1] > 0,
                "PrefabArchetypeKernel populates separate wall and roof sub-ranges");
    }

    // Contact AO check near foundation (Y <= 0.35m has darker vertex color multiplier than upper wall)
    gW3Prefab.buildPrefabArchetype(PREFAB_MINIMALIS_TROPIS, 9.0f, 7.0f, 2, 3.2f);
    bool hasBaseAO = false;
    for (int32_t v = 0; v < gW3Prefab.outVertCount; ++v) {
        const float py = gW3Prefab.positions[v * 3 + 1];
        const float colR = gW3Prefab.colors[v * 3 + 0];
        if (py <= 0.36f && colR < 0.88f) {
            hasBaseAO = true;
            break;
        }
    }
    checkFn(hasBaseAO, "PrefabArchetypeKernel bakes foundation Contact AO darkening near Y=0..0.35m");

    // Tall building exceeds low-rise height
    gW3Prefab.buildPrefabArchetype(PREFAB_KANTOR_PODIUM, 16.0f, 14.0f, 1, 3.2f);
    float lx0, lx1, ly0, ly1, lz0, lz1;
    measureBounds3(gW3Prefab.positions, gW3Prefab.outVertCount, lx0, lx1, ly0, ly1, lz0, lz1);
    gW3Prefab.buildPrefabArchetype(PREFAB_MENARA_APARTEMEN, 16.0f, 14.0f, 8, 3.2f);
    float hx0, hx1, hy0, hy1, hz0, hz1;
    measureBounds3(gW3Prefab.positions, gW3Prefab.outVertCount, hx0, hx1, hy0, hy1, hz0, hz1);
    checkFn(hy1 > ly1 + 15.0f, "PrefabArchetypeKernel scales multi-story tower height proportionally");
}

void testCustomCadGeometry(void (*checkFn)(bool, const char*)) noexcept {
    // 1. Convex rectangle polygon extrusion with openings
    gW3Cad.polyX[0] = -6.0f; gW3Cad.polyZ[0] = -4.0f;
    gW3Cad.polyX[1] =  6.0f; gW3Cad.polyZ[1] = -4.0f;
    gW3Cad.polyX[2] =  6.0f; gW3Cad.polyZ[2] =  4.0f;
    gW3Cad.polyX[3] = -6.0f; gW3Cad.polyZ[3] =  4.0f;
    const int32_t rectIdx = gW3Cad.buildCustomFloorVolume(4, 0.0f, 3.4f, 0.20f, 1);
    float x0, x1, y0, y1, z0, z1;
    measureBounds3(gW3Cad.positions, gW3Cad.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(rectIdx > 36 && checkFinitePos3(gW3Cad.positions, gW3Cad.outVertCount) &&
            checkIndicesInRange3(gW3Cad.indices, rectIdx, gW3Cad.outVertCount),
            "CustomCadGeometryKernel extrudes convex rectangle with valid finite indices");
    checkFn(y0 >= -0.02f && y1 >= 3.35f && (x1 - x0) >= 11.8f,
            "CustomCadGeometryKernel rectangle bounds match input footprint & story height");
    checkFn(gW3Cad.rangeCount[0] > 0 && gW3Cad.rangeCount[2] > 0 && gW3Cad.rangeCount[3] > 0,
            "CustomCadGeometryKernel fills walls, inset ceiling/floor slab, and window glazing");

    // 2. Concave L-shaped polygon extrusion (6 vertices)
    gW3Cad.polyX[0] = -7.0f; gW3Cad.polyZ[0] = -6.0f;
    gW3Cad.polyX[1] =  7.0f; gW3Cad.polyZ[1] = -6.0f;
    gW3Cad.polyX[2] =  7.0f; gW3Cad.polyZ[2] =  0.0f;
    gW3Cad.polyX[3] =  1.0f; gW3Cad.polyZ[3] =  0.0f;
    gW3Cad.polyX[4] =  1.0f; gW3Cad.polyZ[4] =  6.0f;
    gW3Cad.polyX[5] = -7.0f; gW3Cad.polyZ[5] =  6.0f;
    const int32_t lIdx = gW3Cad.buildCustomFloorVolume(6, 3.4f, 3.2f, 0.22f, 1);
    measureBounds3(gW3Cad.positions, gW3Cad.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(lIdx > 48 && checkFinitePos3(gW3Cad.positions, gW3Cad.outVertCount) &&
            checkFiniteNormUV3(gW3Cad.normals, gW3Cad.uvs, gW3Cad.outVertCount) &&
            checkIndicesInRange3(gW3Cad.indices, lIdx, gW3Cad.outVertCount),
            "CustomCadGeometryKernel ear-clips and extrudes concave L-shaped footprint cleanly");
    checkFn(y0 >= 3.38f && y1 >= 6.58f,
            "CustomCadGeometryKernel upper story sits accurately at baseY=3.4m to topY=6.6m");

    // 3. Multi-wing composite roof (gable & hip)
    const int32_t gableIdx = gW3Cad.buildCompositeWingRoof(12.0f, 8.0f, 6.0f, 7.0f, 4.0f, 3.0f, 6.6f, 2.8f, 1);
    checkFn(gableIdx > 24 && checkFinitePos3(gW3Cad.positions, gW3Cad.outVertCount) &&
            checkIndicesInRange3(gW3Cad.indices, gableIdx, gW3Cad.outVertCount) &&
            gW3Cad.rangeCount[1] > 0,
            "CustomCadGeometryKernel builds composite L-wing gable roof cleanly");

    const int32_t hipIdx = gW3Cad.buildCompositeWingRoof(12.0f, 8.0f, 6.0f, 7.0f, 4.0f, 3.0f, 6.6f, 2.8f, 0);
    measureBounds3(gW3Cad.positions, gW3Cad.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(hipIdx > 24 && checkFinitePos3(gW3Cad.positions, gW3Cad.outVertCount) &&
            y1 >= 9.2f,
            "CustomCadGeometryKernel builds composite L-wing hipped roof up to ridge height");
}

void testPlacemakingProps(void (*checkFn)(bool, const char*)) noexcept {
    for (int32_t p = 0; p < 10; ++p) {
        const int32_t idx = gW3Place.buildPlacemakingLandmark(p, 1.0f);
        float x0, x1, y0, y1, z0, z1;
        measureBounds3(gW3Place.positions, gW3Place.outVertCount, x0, x1, y0, y1, z0, z1);
        checkFn(idx > 12 && checkFinitePos3(gW3Place.positions, gW3Place.outVertCount) &&
                checkFiniteNormUV3(gW3Place.normals, gW3Place.uvs, gW3Place.outVertCount) &&
                checkIndicesInRange3(gW3Place.indices, idx, gW3Place.outVertCount),
                "PlacemakingPropKernel generates valid landmark geometry with 0 NaN");
        checkFn(y0 >= -0.025f && y0 <= 0.025f && y1 > 0.5f,
                "PlacemakingPropKernel snaps every landmark min.y tightly onto ground Y=0");
    }

    gW3Place.buildPlacemakingLandmark(PLACE_TUGU_MONUMENT, 1.0f);
    float sx0, sx1, sy0, sy1, sz0, sz1;
    measureBounds3(gW3Place.positions, gW3Place.outVertCount, sx0, sx1, sy0, sy1, sz0, sz1);
    gW3Place.buildPlacemakingLandmark(PLACE_TUGU_MONUMENT, 1.8f);
    float bx0, bx1, by0, by1, bz0, bz1;
    measureBounds3(gW3Place.positions, gW3Place.outVertCount, bx0, bx1, by0, by1, bz0, bz1);
    checkFn(by1 > sy1 * 1.6f, "PlacemakingPropKernel scales monument height proportionally");
}

void testDistrictSubdivision(void (*checkFn)(bool, const char*)) noexcept {
    // 80m x 80m rectangular district block
    auto loadSquare80 = []() noexcept {
        gW3Subdiv.reset();
        gW3Subdiv.polyX[0] = -40.0f; gW3Subdiv.polyZ[0] = -40.0f;
        gW3Subdiv.polyX[1] =  40.0f; gW3Subdiv.polyZ[1] = -40.0f;
        gW3Subdiv.polyX[2] =  40.0f; gW3Subdiv.polyZ[2] =  40.0f;
        gW3Subdiv.polyX[3] = -40.0f; gW3Subdiv.polyZ[3] =  40.0f;
    };

    // 1. Grid: 0 cul-de-sacs
    loadSquare80();
    const int32_t gridLots = gW3Subdiv.subdivideDistrict(4, PATTERN_GRID, DENSITY_ROOMY, PARKING_STANDARD, 8.0f);
    checkFn(gridLots > 0 && gW3Subdiv.outRoadCount > 0 && gW3Subdiv.outCulDeSacCount == 0,
            "DistrictSubdivisionKernel GRID packs lots & roads with 0 cul-de-sacs");
    for (int32_t i = 0; i < gridLots; ++i) {
        checkFn(gW3Subdiv.pointInPolygon(gW3Subdiv.lotCx[i], gW3Subdiv.lotCz[i], 4) == 1,
                "DistrictSubdivisionKernel lot center lies strictly inside district polygon");
    }

    // 2. Curvy: 0 cul-de-sacs
    loadSquare80();
    const int32_t curvyLots = gW3Subdiv.subdivideDistrict(4, PATTERN_CURVY, DENSITY_COMPACT, PARKING_NONE, 8.0f);
    checkFn(curvyLots > 0 && gW3Subdiv.outRoadCount > 0 && gW3Subdiv.outCulDeSacCount == 0,
            "DistrictSubdivisionKernel CURVY generates sinuous street with 0 cul-de-sacs");

    // 3. Cul-de-sac: strictly <= 1 turnaround bulb
    loadSquare80();
    const int32_t cdsLots = gW3Subdiv.subdivideDistrict(4, PATTERN_CUL_DE_SAC, DENSITY_ROOMY, PARKING_STANDARD, 8.0f);
    checkFn(cdsLots >= 0 && gW3Subdiv.outCulDeSacCount <= 1,
            "DistrictSubdivisionKernel CUL_DE_SAC enforces strictly at most 1 turnaround bulb");

    // 4. Superblock: central green park radius > 0 & pedestrian paths
    loadSquare80();
    const int32_t sbLots = gW3Subdiv.subdivideDistrict(4, PATTERN_SUPERBLOCK, DENSITY_SPACIOUS, PARKING_GENEROUS, 8.0f);
    bool hasPedPath = false;
    for (int32_t r = 0; r < gW3Subdiv.outRoadCount; ++r) {
        if (gW3Subdiv.roadIsPedestrian[r] != 0) hasPedPath = true;
    }
    checkFn(sbLots > 0 && gW3Subdiv.outParkRadius > 0.0f && hasPedPath,
            "DistrictSubdivisionKernel SUPERBLOCK creates central green park and pedestrian spine");

    // 5. Fence deduplication: no two emitted fence segments match within 0.35m
    bool dupFenceFound = false;
    for (int32_t a = 0; a < gW3Subdiv.outFenceCount && !dupFenceFound; ++a) {
        for (int32_t b = a + 1; b < gW3Subdiv.outFenceCount; ++b) {
            const float dSame = hypot2f(gW3Subdiv.fenceAx[a] - gW3Subdiv.fenceAx[b], gW3Subdiv.fenceAz[a] - gW3Subdiv.fenceAz[b]) +
                                hypot2f(gW3Subdiv.fenceBx[a] - gW3Subdiv.fenceBx[b], gW3Subdiv.fenceBz[a] - gW3Subdiv.fenceBz[b]);
            const float dFlip = hypot2f(gW3Subdiv.fenceAx[a] - gW3Subdiv.fenceBx[b], gW3Subdiv.fenceAz[a] - gW3Subdiv.fenceBz[b]) +
                                hypot2f(gW3Subdiv.fenceBx[a] - gW3Subdiv.fenceAx[b], gW3Subdiv.fenceBz[a] - gW3Subdiv.fenceAz[b]);
            if (dSame < 0.25f || dFlip < 0.25f) {
                dupFenceFound = true;
                break;
            }
        }
    }
    checkFn(gW3Subdiv.outFenceCount > 0 && !dupFenceFound,
            "DistrictSubdivisionKernel deduplicates shared perimeter fences cleanly");

    // 6. Concave L-shaped district clipping: no lot center falls outside notch
    gW3Subdiv.reset();
    gW3Subdiv.polyX[0] = -45.0f; gW3Subdiv.polyZ[0] = -45.0f;
    gW3Subdiv.polyX[1] =  45.0f; gW3Subdiv.polyZ[1] = -45.0f;
    gW3Subdiv.polyX[2] =  45.0f; gW3Subdiv.polyZ[2] =  0.0f;
    gW3Subdiv.polyX[3] =  5.0f;  gW3Subdiv.polyZ[3] =  0.0f;
    gW3Subdiv.polyX[4] =  5.0f;  gW3Subdiv.polyZ[4] =  45.0f;
    gW3Subdiv.polyX[5] = -45.0f; gW3Subdiv.polyZ[5] =  45.0f;
    const int32_t lLots = gW3Subdiv.subdivideDistrict(6, PATTERN_GRID, DENSITY_COMPACT, PARKING_STANDARD, 8.0f);
    bool allInsideL = true;
    for (int32_t i = 0; i < lLots; ++i) {
        if (gW3Subdiv.pointInPolygon(gW3Subdiv.lotCx[i], gW3Subdiv.lotCz[i], 6) == 0) {
            allInsideL = false;
            break;
        }
    }
    checkFn(lLots > 0 && allInsideL,
            "DistrictSubdivisionKernel clips lots cleanly against concave L-shaped blocks");

    // 7. Density & parking KDB/KDH invariants
    loadSquare80();
    gW3Subdiv.subdivideDistrict(4, PATTERN_GRID, DENSITY_COMPACT, PARKING_NONE, 8.0f);
    const float kdbCompact = gW3Subdiv.outLotCount > 0 ? gW3Subdiv.lotKdbPct[0] : 0.0f;
    loadSquare80();
    gW3Subdiv.subdivideDistrict(4, PATTERN_GRID, DENSITY_SPACIOUS, PARKING_GENEROUS, 8.0f);
    const float kdbSpacious = gW3Subdiv.outLotCount > 0 ? gW3Subdiv.lotKdbPct[0] : 99.0f;
    const float parkGen = gW3Subdiv.outLotCount > 0 ? gW3Subdiv.lotParkAreaM2[0] : 0.0f;
    checkFn(kdbCompact > kdbSpacious && parkGen > 10.0f,
            "DistrictSubdivisionKernel enforces compact > spacious KDB% and generous parking area");
}

void testBridgeViaductMesh(void (*checkFn)(bool, const char*)) noexcept {
    gW3Terrain.configure(400.0f, 40);
    gW3Terrain.applyGeographicPreset(0);

    const int32_t nSamples = 32;
    for (int32_t i = 0; i < nSamples; ++i) {
        const float t = static_cast<float>(i) / static_cast<float>(nSamples - 1);
        gW3Bridge.sampleX[i] = -60.0f + t * 120.0f;
        gW3Bridge.sampleZ[i] = 0.0f;
        gW3Bridge.sampleY[i] = (i >= 4 && i <= 27) ? 9.5f : 1.0f;
        gW3Bridge.sampleNormX[i] = 0.0f;
        gW3Bridge.sampleNormZ[i] = 1.0f;
        gW3Bridge.sampleDist[i] = t * 120.0f;
        gW3Bridge.sampleIsBridge[i] = (i >= 4 && i <= 27) ? 1 : 0;
    }

    const int32_t idx = gW3Bridge.buildBridgeSuperstructure(nSamples, 5.2f, 0.25f, 0.90f, 22.0f, &gW3Terrain);
    float x0, x1, y0, y1, z0, z1;
    measureBounds3(gW3Bridge.positions, gW3Bridge.outVertCount, x0, x1, y0, y1, z0, z1);
    checkFn(idx > 60 && checkFinitePos3(gW3Bridge.positions, gW3Bridge.outVertCount) &&
            checkIndicesInRange3(gW3Bridge.indices, idx, gW3Bridge.outVertCount),
            "BridgeViaductMeshKernel emits finite indexed viaduct geometry");
    checkFn(gW3Bridge.outPierCount >= 2 && gW3Bridge.rangeCount[0] > 0 &&
            gW3Bridge.rangeCount[1] > 0 && gW3Bridge.rangeCount[2] > 0,
            "BridgeViaductMeshKernel builds box girder, cylindrical piers, and barriers");
    checkFn(y0 < 1.0f && y1 >= 9.8f,
            "BridgeViaductMeshKernel anchors piers into terrain below deck and raises barriers above deck");
}

void testAtmosphereWeather(void (*checkFn)(bool, const char*)) noexcept {
    // 1. Dry midday protection: roughness strictly >= 0.90f when wetness == 0
    gW3Atmo.evaluateAtmosphereState(12.0f, ATMO_TROPICAL_SUNNY, 0, 0.016f, 0.0f);
    checkFn(gW3Atmo.outWetnessFactor == 0.0f && gW3Atmo.outAsphaltRoughness >= 0.90f &&
            gW3Atmo.outAlbedoDarkenScale == 1.0f && gW3Atmo.outNightGlowFactor == 0.0f,
            "AtmosphereWeatherKernel locks dry porous asphalt roughness >= 0.90 and day nightGlow=0");

    // 2. Exact FogExp2 == SkyDome Horizon sync across all 6 presets
    for (int32_t preset = 0; preset <= 5; ++preset) {
        gW3Atmo.evaluateAtmosphereState(15.5f, preset, (preset == ATMO_MONSOON_RAIN) ? 1 : 0, 0.5f, 0.0f);
        const float fogDiff = absf(gW3Atmo.outFogRgb[0] - gW3Atmo.outHorizonRgb[0]) +
                              absf(gW3Atmo.outFogRgb[1] - gW3Atmo.outHorizonRgb[1]) +
                              absf(gW3Atmo.outFogRgb[2] - gW3Atmo.outHorizonRgb[2]);
        checkFn(fogDiff < 1e-5f && gW3Atmo.outFogDensity > 0.0f,
                "AtmosphereWeatherKernel synchronizes FogExp2 RGB identically with SkyDome Horizon");
    }

    // 3. 4-second rain wetness ramp (0 -> 1.0 over 4s, lowering roughness smoothly)
    float w = 0.0f;
    for (int32_t step = 0; step < 8; ++step) {
        gW3Atmo.evaluateAtmosphereState(14.0f, ATMO_MONSOON_RAIN, 1, 0.5f, w);
        w = gW3Atmo.outWetnessFactor;
    }
    checkFn(w > 0.99f && gW3Atmo.outAsphaltRoughness <= 0.30f && gW3Atmo.outAlbedoDarkenScale < 0.80f,
            "AtmosphereWeatherKernel ramps wetness to 1.0 over 4s and applies wet asphalt PBR");

    // 4. Drying back to 0 restores dry matte roughness >= 0.90
    for (int32_t step = 0; step < 10; ++step) {
        gW3Atmo.evaluateAtmosphereState(12.0f, ATMO_TROPICAL_SUNNY, 0, 0.5f, w);
        w = gW3Atmo.outWetnessFactor;
    }
    checkFn(w == 0.0f && gW3Atmo.outAsphaltRoughness >= 0.90f,
            "AtmosphereWeatherKernel restores matte roughness >= 0.90 after drying");

    // 5. Night glow trigger strictly 17:40 - 05:45 WIB
    gW3Atmo.evaluateAtmosphereState(20.0f, ATMO_TROPICAL_SUNNY, 0, 0.016f, 0.0f);
    checkFn(gW3Atmo.outNightGlowFactor == 1.0f, "AtmosphereWeatherKernel enables night lights at 20:00 WIB");
    gW3Atmo.evaluateAtmosphereState(5.5f, ATMO_TROPICAL_SUNNY, 0, 0.016f, 0.0f);
    checkFn(gW3Atmo.outNightGlowFactor == 1.0f, "AtmosphereWeatherKernel keeps night lights on at 05:30 WIB");

    // 6. Raindrop particle initialization and wrapping around camera
    gW3Atmo.initRainParticles(512, 100.0f, -50.0f, 80.0f);
    const int32_t wrapped = gW3Atmo.stepRainParticles(512, 2.0f, 100.0f, 12.0f, -50.0f, 3.0f, 1.5f, 80.0f);
    bool allRainFinite = true;
    for (int32_t i = 0; i < 512 * 3; ++i) {
        if (!finite3(gW3Atmo.rainPositions[i])) {
            allRainFinite = false;
            break;
        }
    }
    checkFn(wrapped > 0 && allRainFinite,
            "AtmosphereWeatherKernel steps & wraps 512 raindrops around moving camera with 0 NaN");

    // 7. Multi-biome heightfield synthesis across all 6 geography modes
    gW3Terrain.configure(400.0f, 32);
    for (int32_t geo = 0; geo <= 5; ++geo) {
        const int32_t nv = gW3Atmo.synthesizeBiomeHeightfield(&gW3Terrain, geo, 1337u + static_cast<uint32_t>(geo));
        float minH = 1e9f, maxH = -1e9f;
        for (int32_t i = 0; i < nv; ++i) {
            const float h = gW3Terrain.heights[i];
            if (h < minH) minH = h;
            if (h > maxH) maxH = h;
        }
        checkFn(nv == 33 * 33 && finite3(minH) && finite3(maxH) && (maxH > minH),
                "AtmosphereWeatherKernel synthesizes non-flat finite biome heightfields across all 6 presets");
    }
}

} // namespace

void runV6Wave3Tests(void (*checkFn)(bool, const char*)) {
    testPrefabArchetypes(checkFn);
    testCustomCadGeometry(checkFn);
    testPlacemakingProps(checkFn);
    testDistrictSubdivision(checkFn);
    testBridgeViaductMesh(checkFn);
    testAtmosphereWeather(checkFn);
}
