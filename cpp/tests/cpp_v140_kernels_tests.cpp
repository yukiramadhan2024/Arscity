#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"
#include "core/physics/CollisionKernel.hpp"
#include "core/render/VisibilityCullerKernel.hpp"
#include "core/simulation/ClimateGridKernel.hpp"

using namespace arscity::math;
using namespace arscity::terrain;
using namespace arscity::physics;
using namespace arscity::render;
using namespace arscity::simulation;

namespace {

inline bool finite140(float v) noexcept {
    return (v == v) && (v > -1e30f) && (v < 1e30f);
}

inline bool near140(float a, float b, float eps = 1e-3f) noexcept {
    return absf(a - b) <= eps;
}

// Global/BSS arenas to avoid large stack allocations
CollisionKernel gV140Col;
VisibilityCullerKernel gV140Vis;
ClimateGridKernel gV140Climate;
TerrainKernel gV140Terrain;

void testCollisionKernel(void (*checkFn)(bool, const char*)) noexcept {
    // 1. AABB/OBB registration, layer filtering & O(1) spatial hash broadphase
    gV140Col.reset(16.0f);
    const int32_t bWall = gV140Col.addAabb(101, COLLISION_LAYER_BUILDING, 10.0f, 12.0f, 0.0f, 8.0f, -20.0f, 20.0f);
    const int32_t bRot  = gV140Col.addObb(102, COLLISION_LAYER_BUILDING, 30.0f, 0.0f, 4.0f, 2.0f, PI * 0.25f, 0.0f, 10.0f);
    const int32_t bProp = gV140Col.addAabb(201, COLLISION_LAYER_PROP, -5.0f, -3.0f, 0.0f, 2.0f, -1.0f, 1.0f);
    const int32_t bFly  = gV140Col.addAabb(301, COLLISION_LAYER_BUILDING, 10.0f, 12.0f, 7.0f, 12.0f, -20.0f, 20.0f);
    checkFn(bWall == 0 && bRot == 1 && bProp == 2 && bFly == 3 && gV140Col.bodyCount == 4,
            "v14.0 CollisionKernel registers AABB and rotated OBB colliders cleanly");

    const int32_t bldHits = gV140Col.queryAabbBroadphase(9.0f, 13.0f, 0.0f, 3.0f, -2.0f, 2.0f, COLLISION_LAYER_BUILDING);
    checkFn(bldHits == 1 && gV140Col.outHitUserIds[0] == 101,
            "v14.0 CollisionKernel AABB broadphase filters accurately by Y-bounds and layer mask");

    const int32_t propHits = gV140Col.queryAabbBroadphase(-10.0f, 15.0f, 0.0f, 3.0f, -5.0f, 5.0f, COLLISION_LAYER_PROP);
    checkFn(propHits == 1 && gV140Col.outHitUserIds[0] == 201,
            "v14.0 CollisionKernel isolates PROP layer queries from BUILDING colliders");

    // 2. Exact 2D SAT narrowphase on rotated OBB vs vehicle OBB
    const int32_t hitRot = gV140Col.testObbOverlap(30.0f, 0.0f, 1.0f, 2.2f, 0.0f, 0.0f, 2.0f, COLLISION_LAYER_BUILDING, -1);
    checkFn(hitRot == 1 && gV140Col.outHitUserId == 102 && gV140Col.outPenetration > 0.5f &&
            finite140(gV140Col.outMtvX) && finite140(gV140Col.outMtvZ),
            "v14.0 CollisionKernel 2D SAT detects rotated OBB overlap with finite MTV");

    // Clear corner outside 45-degree rotated OBB (its tight AABB corner would false-positive, SAT must return 0)
    // Rotated 4x2 half-extent OBB at (30,0) rotated 45 deg: corners along axes; point (34.0, 4.0) is outside rotated OBB
    const int32_t clearCorner = gV140Col.testObbOverlap(34.1f, 4.1f, 0.2f, 0.2f, 0.0f, 0.0f, 2.0f, COLLISION_LAYER_BUILDING, -1);
    checkFn(clearCorner == 0,
            "v14.0 CollisionKernel 2D SAT eliminates rotated-OBB AABB corner false positives");

    // 3. Pedestrian circle overlap & push-out MTV recovery
    const int32_t pedHit = gV140Col.testCircleOverlap(9.8f, 0.0f, 0.45f, 0.0f, 1.8f, COLLISION_LAYER_BUILDING, -1);
    checkFn(pedHit == 1 && gV140Col.outHitUserId == 101 && gV140Col.outNormalX < -0.95f &&
            near140(gV140Col.outPenetration, 0.25f, 1e-3f),
            "v14.0 CollisionKernel circle narrowphase returns exact normal and penetration depth");

    // 4. Swept segment CCD anti-tunneling for high-speed vehicle crossing thin wall [10..12]
    const int32_t sweepBlocked = gV140Col.sweepObbSegment(
        0.0f, 0.0f, 25.0f, 6.0f,
        1.0f, 2.0f, 0.0f, 0.0f, 2.0f,
        COLLISION_LAYER_BUILDING, -1, 0.45f
    );
    checkFn(sweepBlocked == 0 && gV140Col.outHitUserId == 101 &&
            gV140Col.outSafeX < 9.05f && gV140Col.outSweepToi > 0.25f && gV140Col.outSweepToi < 0.45f &&
            gV140Col.outNormalX < -0.95f && gV140Col.outSlideZ > gV140Col.outSafeZ + 0.5f,
            "v14.0 CollisionKernel swept OBB CCD prevents tunneling across thin wall and computes tangent wall slide");

    // 5. Swept segment CCD open corridor fast-path & ignoreUserId
    // Sweeping past bWall [10..12] to x=22 (staying clear of bRot at x=30) with ignoreUserId=101 must pass clear
    const int32_t sweepIgnored = gV140Col.sweepObbSegment(
        0.0f, 0.0f, 22.0f, 0.0f,
        1.0f, 2.0f, 0.0f, 0.0f, 2.0f,
        COLLISION_LAYER_BUILDING, 101, 0.45f
    );
    checkFn(sweepIgnored == 1 && near140(gV140Col.outSafeX, 22.0f, 1e-3f) && near140(gV140Col.outSweepToi, 1.0f, 1e-4f),
            "v14.0 CollisionKernel honors ignoreUserId and passes clear segments cleanly");

    // Sweeping further to x=28 with ignoreUserId=101 crosses ignored bWall and cleanly catches rotated bRot (102)
    const int32_t sweepNextHit = gV140Col.sweepObbSegment(
        0.0f, 0.0f, 28.0f, 0.0f,
        1.0f, 2.0f, 0.0f, 0.0f, 2.0f,
        COLLISION_LAYER_BUILDING, 101, 0.45f
    );
    checkFn(sweepNextHit == 0 && gV140Col.outHitUserId == 102 && gV140Col.outSafeX < 25.0f,
            "v14.0 CollisionKernel skips ignored wall and stops accurately at rotated obstacle beyond it");

    // 6. Swept circle CCD for pedestrians
    const int32_t pedSweep = gV140Col.sweepCircleSegment(
        6.0f, 0.0f, 15.0f, 3.0f,
        0.4f, 0.0f, 1.8f,
        COLLISION_LAYER_BUILDING, -1, 0.35f
    );
    checkFn(pedSweep == 0 && gV140Col.outSafeX < 9.65f && gV140Col.outSlideZ > gV140Col.outSafeZ,
            "v14.0 CollisionKernel swept circle CCD halts pedestrian cleanly before wall with slide");

    // 7. Flat-buffer bulk buildBroadphaseFromBuffers + wide-area SIMD128 query + batchSweepObb
    gV140Col.reset(16.0f);
    for (int32_t i = 0; i < 64; ++i) {
        gV140Col.bodyUserId[i] = 1000 + i;
        gV140Col.bodyLayerMask[i] = COLLISION_LAYER_BUILDING;
        gV140Col.bodyKind[i] = (i & 1) ? COLLIDER_KIND_OBB : COLLIDER_KIND_AABB;
        gV140Col.bodyCx[i] = static_cast<float>((i % 8) * 30 - 105);
        gV140Col.bodyCz[i] = static_cast<float>((i / 8) * 30 - 105);
        gV140Col.bodyHalfW[i] = 4.0f;
        gV140Col.bodyHalfD[i] = 4.0f;
        gV140Col.bodyYaw[i] = (i & 1) ? 0.35f : 0.0f;
        gV140Col.bodyMinY[i] = 0.0f;
        gV140Col.bodyMaxY[i] = 12.0f;
    }
    const int32_t built = gV140Col.buildBroadphaseFromBuffers(64, 16.0f);
    const int32_t wideHits = gV140Col.queryAabbBroadphase(-200.0f, 200.0f, 0.0f, 5.0f, -200.0f, 200.0f, COLLISION_LAYER_BUILDING);
    checkFn(built == 64 && wideHits == 64,
            "v14.0 CollisionKernel flat-buffer SIMD128 broadphase indexes and returns all 64 bodies on wide query");

    gV140Col.queryFromX[0] = -120.0f; gV140Col.queryFromZ[0] = -105.0f;
    gV140Col.queryToX[0]   = -95.0f;  gV140Col.queryToZ[0]   = -105.0f;
    gV140Col.queryHalfW[0] = 1.0f;    gV140Col.queryHalfD[0] = 2.0f;
    gV140Col.queryYaw[0]   = 0.0f;    gV140Col.queryMinY[0]  = 0.0f;
    gV140Col.queryMaxY[0]  = 2.0f;    gV140Col.queryLayerMask[0] = COLLISION_LAYER_BUILDING;
    gV140Col.queryIgnoreUserId[0] = -1;

    gV140Col.queryFromX[1] = -90.0f;  gV140Col.queryFromZ[1] = -90.0f;
    gV140Col.queryToX[1]   = -88.0f;  gV140Col.queryToZ[1]   = -90.0f;
    gV140Col.queryHalfW[1] = 1.0f;    gV140Col.queryHalfD[1] = 2.0f;
    gV140Col.queryYaw[1]   = 0.0f;    gV140Col.queryMinY[1]  = 0.0f;
    gV140Col.queryMaxY[1]  = 2.0f;    gV140Col.queryLayerMask[1] = COLLISION_LAYER_BUILDING;
    gV140Col.queryIgnoreUserId[1] = -1;

    const int32_t clearBatch = gV140Col.batchSweepObb(2, 0.45f);
    checkFn(clearBatch == 1 && gV140Col.outBatchClear[0] == 0 && gV140Col.outBatchHitUserId[0] == 1000 &&
            gV140Col.outBatchClear[1] == 1,
            "v14.0 CollisionKernel batchSweepObb resolves mixed blocked & clear sweeps in one call");
}

void testVisibilityCullerKernel(void (*checkFn)(bool, const char*)) noexcept {
    // Construct a canonical perspective ViewProjection matrix:
    // Camera at (0, 10, 0) looking down -Z (standard OpenGL/Three.js NDC [-1..1]^3):
    // Using simple ortho-box ViewProjection mapping X:[-100,100], Y:[-50,50], Z:[0,-200] -> NDC [-1,1]
    // Column-major:
    // x' = x / 100, y' = y / 50, z' = -(z + 100) / 100  (so z in [-200, 0] -> z' in [-1, 1])
    for (int32_t k = 0; k < 16; ++k) gV140Vis.viewProjMatrix[k] = 0.0f;
    gV140Vis.viewProjMatrix[0]  = 0.01f;  // m00
    gV140Vis.viewProjMatrix[5]  = 0.02f;  // m11
    gV140Vis.viewProjMatrix[10] = -0.01f; // m22
    gV140Vis.viewProjMatrix[14] = -1.0f;  // m23 (col 3 row 2)
    gV140Vis.viewProjMatrix[15] = 1.0f;   // m33
    gV140Vis.extractFrustumPlanes();

    // Verify 6 normalized planes (Left x>=-100, Right x<=100, Bottom y>=-50, Top y<=50, Near z<=0, Far z>=-200)
    checkFn(near140(gV140Vis.planes[0 * 4 + 0], 1.0f, 1e-4f) && near140(gV140Vis.planes[0 * 4 + 3], 100.0f, 1e-2f) &&
            near140(gV140Vis.planes[1 * 4 + 0], -1.0f, 1e-4f) && near140(gV140Vis.planes[1 * 4 + 3], 100.0f, 1e-2f) &&
            near140(gV140Vis.planes[4 * 4 + 2], -1.0f, 1e-4f) && near140(gV140Vis.planes[5 * 4 + 2], 1.0f, 1e-4f),
            "v14.0 VisibilityCullerKernel extracts 6 normalized Gribb-Hartmann frustum planes accurately");

    // 1. Sphere batch culling with 10 objects (tests SIMD128 4-wide loop + scalar tail)
    gV140Vis.reset(10);
    // 0: Near LOD0 inside frustum (0, 0, -20)
    gV140Vis.centerX[0] = 0.0f;   gV140Vis.centerY[0] = 0.0f; gV140Vis.centerZ[0] = -20.0f; gV140Vis.radius[0] = 4.0f;
    // 1: Mid LOD1 inside frustum (20, 0, -80)
    gV140Vis.centerX[1] = 20.0f;  gV140Vis.centerY[1] = 0.0f; gV140Vis.centerZ[1] = -80.0f; gV140Vis.radius[1] = 5.0f;
    // 2: Far LOD2 inside frustum (-30, 0, -170)
    gV140Vis.centerX[2] = -30.0f; gV140Vis.centerY[2] = 0.0f; gV140Vis.centerZ[2] = -170.0f; gV140Vis.radius[2] = 5.0f;
    // 3: Behind camera (+Z = +30) -> Frustum culled!
    gV140Vis.centerX[3] = 0.0f;   gV140Vis.centerY[3] = 0.0f; gV140Vis.centerZ[3] = 30.0f;  gV140Vis.radius[3] = 3.0f;
    // 4: Left of frustum (X = -150) -> Frustum culled!
    gV140Vis.centerX[4] = -150.0f; gV140Vis.centerY[4] = 0.0f; gV140Vis.centerZ[4] = -50.0f; gV140Vis.radius[4] = 5.0f;
    // 5: Beyond maxDist (Z = -195, dist=195 > maxDist=185) -> Distance culled!
    gV140Vis.centerX[5] = 0.0f;   gV140Vis.centerY[5] = 0.0f; gV140Vis.centerZ[5] = -195.0f; gV140Vis.radius[5] = 2.0f;
    // 6: Behind camera at +Z=+5m, within nearBypassDist=10m -> KEPT visible as LOD0!
    gV140Vis.centerX[6] = 0.0f;   gV140Vis.centerY[6] = 0.0f; gV140Vis.centerZ[6] = 5.0f;   gV140Vis.radius[6] = 2.0f;
    // 7: Inactive object -> Culled!
    gV140Vis.centerX[7] = 0.0f;   gV140Vis.centerY[7] = 0.0f; gV140Vis.centerZ[7] = -30.0f; gV140Vis.radius[7] = 3.0f;
    gV140Vis.flags[7] = 0u;
    // 8: Always-visible far landmark -> KEPT visible even outside frustum & maxDist!
    gV140Vis.centerX[8] = 500.0f; gV140Vis.centerY[8] = 0.0f; gV140Vis.centerZ[8] = 500.0f; gV140Vis.radius[8] = 10.0f;
    gV140Vis.flags[8] = VIS_FLAG_ACTIVE | VIS_FLAG_ALWAYS_VISIBLE;
    // 9: Tail scalar object (index 9) grazing right plane (X=104, r=6 -> inside!)
    gV140Vis.centerX[9] = 104.0f; gV140Vis.centerY[9] = 0.0f; gV140Vis.centerZ[9] = -40.0f; gV140Vis.radius[9] = 6.0f;

    const int32_t visN = gV140Vis.cullSpheresBatch(10, 0.0f, 0.0f, 0.0f, 50.0f, 130.0f, 185.0f, 10.0f, 0.0f);
    checkFn(visN == 6 && gV140Vis.outFrustumCulledCount == 2 && gV140Vis.outDistanceCulledCount == 1 &&
            gV140Vis.outLod0Count == 2 && gV140Vis.outLod1Count == 2 && gV140Vis.outLod2Count == 2,
            "v14.0 VisibilityCullerKernel SIMD128 sphere batch packs exact visible & LOD0/1/2 index counts");

    checkFn(gV140Vis.outVisibleMask[0] == 1 && gV140Vis.outVisibleMask[3] == 0 &&
            gV140Vis.outVisibleMask[4] == 0 && gV140Vis.outVisibleMask[5] == 0 &&
            gV140Vis.outVisibleMask[6] == 1 && gV140Vis.outVisibleMask[7] == 0 &&
            gV140Vis.outVisibleMask[8] == 1 && gV140Vis.outVisibleMask[9] == 1 &&
            gV140Vis.outLod0Indices[0] == 0 && gV140Vis.outLod0Indices[1] == 6 &&
            gV140Vis.outLod1Indices[0] == 1 && gV140Vis.outLod1Indices[1] == 9,
            "v14.0 VisibilityCullerKernel compact visible & per-LOD index packing matches expected indices");

    // 2. Hysteresis prevents LOD flicker when object 0 moves slightly past lod0Dist (50m -> 53m < 50+5m)
    gV140Vis.centerZ[0] = -53.0f;
    gV140Vis.cullSpheresBatch(1, 0.0f, 0.0f, 0.0f, 50.0f, 130.0f, 185.0f, 0.0f, 5.0f);
    const uint8_t tierWithHyst = gV140Vis.outLodTier[0];
    gV140Vis.centerZ[0] = -57.0f;
    gV140Vis.cullSpheresBatch(1, 0.0f, 0.0f, 0.0f, 50.0f, 130.0f, 185.0f, 0.0f, 5.0f);
    const uint8_t tierPastHyst = gV140Vis.outLodTier[0];
    checkFn(tierWithHyst == VIS_LOD_NEAR && tierPastHyst == VIS_LOD_MID,
            "v14.0 VisibilityCullerKernel LOD hysteresis suppresses boundary flicker cleanly");

    // 3. AABB 6-plane culling (exact p-vertex projection radius)
    gV140Vis.reset(5);
    for (int32_t i = 0; i < 5; ++i) {
        gV140Vis.centerY[i] = 0.0f;
        gV140Vis.centerZ[i] = -60.0f;
        gV140Vis.halfExtX[i] = 8.0f;
        gV140Vis.halfExtY[i] = 10.0f;
        gV140Vis.halfExtZ[i] = 4.0f;
    }
    gV140Vis.centerX[0] = 0.0f;    // Inside
    gV140Vis.centerX[1] = 106.0f;  // Grazing right plane (106 - 8 = 98 <= 100 -> visible!)
    gV140Vis.centerX[2] = 112.0f;  // Outside right plane (112 - 8 = 104 > 100 -> culled!)
    gV140Vis.centerX[3] = -105.0f; // Grazing left plane (-105 + 8 = -97 >= -100 -> visible!)
    gV140Vis.centerX[4] = -120.0f; // Outside left plane -> culled!
    const int32_t aabbVis = gV140Vis.cullAabbsBatch(5, 0.0f, 0.0f, 0.0f, 80.0f, 160.0f, 300.0f, 0.0f, 0.0f);
    checkFn(aabbVis == 3 && gV140Vis.outVisibleIndices[0] == 0 &&
            gV140Vis.outVisibleIndices[1] == 1 && gV140Vis.outVisibleIndices[2] == 3,
            "v14.0 VisibilityCullerKernel SIMD128 AABB culling evaluates exact p-vertex frustum intersection");
}

void testClimateGridKernel(void (*checkFn)(bool, const char*)) noexcept {
    // 1. Adaptive resolution across 400m -> 2000m maps
    gV140Climate.configure(400.0f, 0);
    checkFn(gV140Climate.gridDim == 64 && near140(gV140Climate.cellSize, 6.25f, 1e-3f),
            "v14.0 ClimateGridKernel auto-selects 64x64 grid for 400m map");

    gV140Climate.configure(2000.0f, 0);
    checkFn(gV140Climate.gridDim == 128 && near140(gV140Climate.cellSize, 2000.0f / 128.0f, 1e-2f),
            "v14.0 ClimateGridKernel auto-scales to 128x128 grid for 2000m mega-map");

    // 2. Flood runoff simulation on a 1000m valley map (96x96 grid) + 64x64 RGBA texture pack
    gV140Terrain.configure(1000.0f, 64);
    for (int32_t r = 0; r <= 64; ++r) {
        const float wz = -500.0f + static_cast<float>(r) * (1000.0f / 64.0f);
        for (int32_t c = 0; c <= 64; ++c) {
            const float wx = -500.0f + static_cast<float>(c) * (1000.0f / 64.0f);
            const float dist = hypot2f(wx, wz);
            gV140Terrain.heights[r * 65 + c] = (dist < 120.0f) ? 0.1f : 3.0f;
        }
    }
    gV140Climate.configure(1000.0f, 0);
    checkFn(gV140Climate.gridDim == 96, "v14.0 ClimateGridKernel auto-selects 96x96 grid for 1000m map");
    gV140Climate.syncGroundFromTerrain(&gV140Terrain);
    gV140Climate.resetFloodHydrology();
    gV140Climate.applyLotKdh(-30.0f, 0.0f, 35.0f, 35.0f, 0.05f); // Impermeable basin lot
    gV140Climate.applyLotKdh(180.0f, 0.0f, 35.0f, 35.0f, 0.45f); // High-KDH upland garden
    for (int32_t s = 0; s < 65; ++s) {
        gV140Climate.stepFlood(0.10f, 140.0f, 1.0f);
    }
    const float basinD = gV140Climate.sampleFloodDepthAt(-30.0f, 0.0f);
    const float greenD = gV140Climate.sampleFloodDepthAt(180.0f, 0.0f);
    const float peakVol = gV140Climate.outTotalFloodVolumeM3;
    gV140Climate.packFloodRgba64();
    checkFn(gV140Climate.outMaxFloodDepthM > 0.05f && basinD > greenD &&
            gV140Climate.outPeakRunoffSpeedMs > 0.0f && finite140(gV140Climate.outFloodRgba64[2048 * 4 + 1]),
            "v14.0 ClimateGridKernel simulates 2D cellular flood runoff & packs 64x64 RGBA GPU buffer cleanly");

    // Adding subsurface drainage corridor reduces flood volume smoothly
    gV140Climate.addDrainageCorridor(-120.0f, 0.0f, 120.0f, 0.0f, 80.0f, 0.045f);
    for (int32_t s = 0; s < 25; ++s) {
        gV140Climate.stepFlood(0.10f, 20.0f, 1.4f);
    }
    checkFn(gV140Climate.outTotalFloodVolumeM3 < peakVol,
            "v14.0 ClimateGridKernel drainage corridors reduce standing flood volume");

    // 3. 2D cellular Thermal Microclimate Grid + exact analytical point-query parity
    gV140Climate.configure(400.0f, 64);
    gV140Climate.resetThermalEntities();
    gV140Climate.addThermalBuilding(10.0f, 10.0f, 4);    // +1.4C at (10,10)
    gV140Climate.addThermalTree(-40.0f, -40.0f);         // -1.5C at (-40,-40)
    gV140Climate.addThermalRiverPoint(60.0f, 0.0f);      // -1.8C at (60,0)

    const int32_t solvedCells = gV140Climate.solveThermalGrid(
        28.0f, 0.35f, 1.5f, 1.8f, 25.0f, 18.0f, 35.0f,
        2.0f, 0.0f, 2, 0
    );
    const float hotCellT = gV140Climate.sampleThermalTempAt(10.0f, 10.0f);
    const float treeCellT = gV140Climate.sampleThermalTempAt(-40.0f, -40.0f);
    const float riverCellT = gV140Climate.sampleThermalTempAt(60.0f, 0.0f);
    checkFn(solvedCells == 64 * 64 && hotCellT > 28.5f && treeCellT < 27.6f && riverCellT < 27.0f &&
            gV140Climate.outMaxTempC > gV140Climate.outMinTempC &&
            gV140Climate.outHotspotCellCount > 0 && gV140Climate.outCoolCellCount > 0,
            "v14.0 ClimateGridKernel solves 2D cellular thermal microclimate UHI, canopy & river cooling with diffusion");

    // Wind advection pushes heat plume downwind (+X > -X at equal distance from heat source)
    const float downwindT = gV140Climate.sampleThermalTempAt(22.0f, 10.0f);
    const float upwindT   = gV140Climate.sampleThermalTempAt(-2.0f, 10.0f);
    checkFn(downwindT > upwindT,
            "v14.0 ClimateGridKernel advects urban heat island plume cleanly along wind vector");

    // Exact analytical point queries match ThermalComfortEngine formulas to 0.01 C
    gV140Climate.queryX[0] = 10.0f;  gV140Climate.queryZ[0] = 10.0f;   // 28 + 1.4 = 29.40
    gV140Climate.queryX[1] = 22.5f;  gV140Climate.queryZ[1] = 10.0f;   // 28 + 0.7 = 28.70
    gV140Climate.queryX[2] = -40.0f; gV140Climate.queryZ[2] = -40.0f;  // 28 - 1.5 = 26.50
    gV140Climate.queryX[3] = 60.0f;  gV140Climate.queryZ[3] = 0.0f;    // 28 - 1.8 = 26.20
    const int32_t qN = gV140Climate.evaluateThermalQueries(
        4, 28.0f, 0.35f, 1.5f, 1.8f, 25.0f, 18.0f, 35.0f
    );
    checkFn(qN == 4 &&
            near140(gV140Climate.outQueryTempC[0], 29.4f, 1e-3f) && gV140Climate.outQueryGrassHex[0] == 0xd97706u &&
            near140(gV140Climate.outQueryTempC[1], 28.7f, 1e-3f) && gV140Climate.outQueryGrassHex[1] == 0x65a30du &&
            near140(gV140Climate.outQueryTempC[2], 26.5f, 1e-3f) && gV140Climate.outQueryGrassHex[2] == 0x22c55eu &&
            near140(gV140Climate.outQueryTempC[3], 26.2f, 1e-3f) && gV140Climate.outQueryGrassHex[3] == 0x22c55eu,
            "v14.0 ClimateGridKernel exact thermal point queries achieve 100% parity with ThermalComfortEngine rules");
}

} // namespace

void runV140KernelTests(void (*checkFn)(bool, const char*)) {
    testCollisionKernel(checkFn);
    testVisibilityCullerKernel(checkFn);
    testClimateGridKernel(checkFn);
}
