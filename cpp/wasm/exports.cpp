#include <stdint.h>
#include "core/math/MathTypes.hpp"
#include "core/terrain/TerrainKernel.hpp"
#include "core/simulation/TrafficKernel.hpp"
#include "core/simulation/PedestrianKernel.hpp"
#include "core/simulation/FloodSimulationKernel.hpp"
#include "core/textures/PbrTextureKernel.hpp"
#include "core/analysis/UrbanAnalysisKernel.hpp"
#include "core/zoning/ZoningGeometryKernel.hpp"
#include "core/roads/RoadGeometryKernel.hpp"
#include "core/roads/RoadSpatialKernel.hpp"
#include "core/geometry/MeshBufferKernel.hpp"
#include "core/physics/PhysicsLodKernel.hpp"
#include "core/aesthetics/SubdivisionAestheticKernel.hpp"
#include "core/world/BiomeFloraKernel.hpp"

#if defined(__wasm__)
#define ARSCITY_EXPORT(name) __attribute__((export_name(#name)))
#else
#define ARSCITY_EXPORT(name)
#endif

namespace {
// Static contiguous zero-allocation arenas (live directly inside WASM linear memory!)
arscity::terrain::TerrainKernel gTerrain;
arscity::simulation::TrafficKernel gTraffic;
arscity::simulation::PedestrianKernel gPedestrian;
arscity::textures::PbrTextureKernel gPbr;
arscity::analysis::UrbanAnalysisKernel gAnalysis;
arscity::zoning::ZoningGeometryKernel gZoning;
arscity::roads::RoadGeometryKernel gRoads;
arscity::physics::PhysicsLodKernel gPhysicsLod;
arscity::aesthetics::SubdivisionAestheticKernel gAesthetics;
arscity::world::BiomeFloraKernel gFlora;
arscity::roads::RoadSpatialKernel gRoadSpatial;
arscity::geometry::MeshBufferKernel gMeshBuf;
arscity::simulation::FloodSimulationKernel gFlood;
} // namespace

extern "C" {

// ==================== CORE METADATA ====================

ARSCITY_EXPORT(arscity_core_version)
int32_t arscity_core_version() {
    return 540; // v5.4.0 (Arscity C++20/WASM Phase 1 + Phase 2 + Phase 3 Core: 9 Kernels)
}

ARSCITY_EXPORT(arscity_has_simd128)
int32_t arscity_has_simd128() {
#if defined(__wasm_simd128__)
    return 1;
#else
    return 0;
#endif
}

ARSCITY_EXPORT(arscity_max_vehicles)
int32_t arscity_max_vehicles() {
    return arscity::simulation::MAX_TRAFFIC_VEHICLES;
}

ARSCITY_EXPORT(arscity_max_pedestrians)
int32_t arscity_max_pedestrians() {
    return arscity::simulation::MAX_PEDESTRIANS;
}

ARSCITY_EXPORT(arscity_max_terrain_segments)
int32_t arscity_max_terrain_segments() {
    return arscity::terrain::MAX_GRID_SEGMENTS;
}

// ==================== TERRAIN KERNEL C ABI ====================

ARSCITY_EXPORT(terrain_configure)
void terrain_configure(float worldSize, int32_t segments) {
    gTerrain.configure(worldSize, segments);
}

ARSCITY_EXPORT(terrain_clear_lakes)
void terrain_clear_lakes() {
    gTerrain.clearLakes();
}

ARSCITY_EXPORT(terrain_add_lake)
int32_t terrain_add_lake(float x, float z, float radius, float waterLevelY) {
    return gTerrain.addLake(x, z, radius, waterLevelY) ? 1 : 0;
}

ARSCITY_EXPORT(terrain_heights_ptr)
float* terrain_heights_ptr() {
    return gTerrain.heights;
}

ARSCITY_EXPORT(terrain_normals_ptr)
float* terrain_normals_ptr() {
    return gTerrain.normals;
}

ARSCITY_EXPORT(terrain_colors_ptr)
float* terrain_colors_ptr() {
    return gTerrain.colors;
}

ARSCITY_EXPORT(terrain_vert_count)
int32_t terrain_vert_count() {
    return gTerrain.vertCount;
}

ARSCITY_EXPORT(terrain_get_height_at)
float terrain_get_height_at(float x, float z) {
    return gTerrain.getHeightAt(x, z);
}

ARSCITY_EXPORT(terrain_compute_normals)
void terrain_compute_normals() {
    gTerrain.computeVertexNormals();
}

ARSCITY_EXPORT(terrain_update_biome_colors)
void terrain_update_biome_colors(int32_t isCoastalPreset) {
    gTerrain.updateBiomeColors(isCoastalPreset != 0);
}

ARSCITY_EXPORT(terrain_apply_sculpt_brush)
void terrain_apply_sculpt_brush(
    int32_t mode,
    float centerX,
    float centerZ,
    float radius,
    float strength,
    float targetHeight
) {
    gTerrain.applySculptBrush(mode, centerX, centerZ, radius, strength, targetHeight);
}

ARSCITY_EXPORT(terrain_expand_bounds_bilinear)
void terrain_expand_bounds_bilinear(
    float oldSize,
    int32_t oldSegments,
    float newSize,
    int32_t newSegments,
    int32_t presetMode,
    float centerBefore
) {
    gTerrain.expandMapBoundsBilinear(oldSize, oldSegments, newSize, newSegments, presetMode, centerBefore);
}

ARSCITY_EXPORT(terrain_clear_road_bed_mask)
void terrain_clear_road_bed_mask() {
    gTerrain.clearRoadBedMask();
}

ARSCITY_EXPORT(terrain_set_road_design_entry)
void terrain_set_road_design_entry(int32_t idx, float designY, int32_t isBed) {
    gTerrain.setRoadDesignEntry(idx, designY, static_cast<uint8_t>(isBed != 0 ? 1 : 0));
}

ARSCITY_EXPORT(terrain_road_design_y_ptr)
float* terrain_road_design_y_ptr() {
    return gTerrain.roadDesignY;
}

ARSCITY_EXPORT(terrain_has_road_design_ptr)
uint8_t* terrain_has_road_design_ptr() {
    return gTerrain.hasRoadDesign;
}

ARSCITY_EXPORT(terrain_road_bed_mask_ptr)
uint8_t* terrain_road_bed_mask_ptr() {
    return gTerrain.roadBedMask;
}

ARSCITY_EXPORT(terrain_reset_road_grade_segs)
void terrain_reset_road_grade_segs() {
    gTerrain.resetRoadGradeSegments();
}

ARSCITY_EXPORT(terrain_add_road_grade_seg)
int32_t terrain_add_road_grade_seg(
    float ax,
    float az,
    float ay,
    float bx,
    float bz,
    float by
) {
    return gTerrain.addRoadGradeSegment(ax, az, ay, bx, bz, by);
}

ARSCITY_EXPORT(terrain_grade_road_corridor)
int32_t terrain_grade_road_corridor(float halfWidth, float shoulderWidth) {
    return gTerrain.gradeRoadCorridor(halfWidth, shoulderWidth);
}

ARSCITY_EXPORT(terrain_grade_circular_pad)
int32_t terrain_grade_circular_pad(
    float cx,
    float cz,
    float targetY,
    float flatRadius,
    float blendWidth,
    int32_t recessBed
) {
    return gTerrain.gradeCircularPad(cx, cz, targetY, flatRadius, blendWidth, recessBed != 0);
}

ARSCITY_EXPORT(terrain_reset_protected_circles)
void terrain_reset_protected_circles() {
    gTerrain.resetProtectedCircles();
}

ARSCITY_EXPORT(terrain_add_protected_circle)
int32_t terrain_add_protected_circle(float x, float z, float innerR, float outerR, float y) {
    return gTerrain.addProtectedCircle(x, z, innerR, outerR, y);
}

ARSCITY_EXPORT(terrain_apply_geographic_preset)
void terrain_apply_geographic_preset(int32_t presetMode) {
    gTerrain.applyGeographicPreset(presetMode);
}

ARSCITY_EXPORT(terrain_heal_reset)
void terrain_heal_reset() {
    gTerrain.resetHealGeometry();
}

ARSCITY_EXPORT(terrain_heal_add_road_seg)
int32_t terrain_heal_add_road_seg(float ax, float az, float bx, float bz, float corridorR) {
    return gTerrain.addHealRoadSegment(ax, az, bx, bz, corridorR);
}

ARSCITY_EXPORT(terrain_heal_add_river_seg)
int32_t terrain_heal_add_river_seg(float ax, float az, float bx, float bz) {
    return gTerrain.addHealRiverSegment(ax, az, bx, bz);
}

ARSCITY_EXPORT(terrain_heal_add_lake)
int32_t terrain_heal_add_lake(float x, float z, float radius) {
    return gTerrain.addHealLake(x, z, radius);
}

ARSCITY_EXPORT(terrain_heal_legacy_roadbeds)
int32_t terrain_heal_legacy_roadbeds() {
    return gTerrain.healLegacyRecessedRoadbeds();
}

// ==================== TRAFFIC KERNEL C ABI ====================

ARSCITY_EXPORT(traffic_reset)
void traffic_reset() {
    gTraffic.resetRoadNetwork();
}

ARSCITY_EXPORT(traffic_add_node)
int32_t traffic_add_node(int32_t id, float x, float y, float z) {
    return gTraffic.addNode(id, x, y, z);
}

ARSCITY_EXPORT(traffic_add_edge)
int32_t traffic_add_edge(
    int32_t id,
    int32_t startNodeIdx,
    int32_t endNodeIdx,
    int32_t roadTypeCode,
    float width,
    float length,
    float p0x, float p0y, float p0z,
    float p1x, float p1y, float p1z,
    float p2x, float p2y, float p2z,
    float p3x, float p3y, float p3z
) {
    return gTraffic.addEdge(
        id, startNodeIdx, endNodeIdx, roadTypeCode, width, length,
        {p0x, p0y, p0z}, {p1x, p1y, p1z}, {p2x, p2y, p2z}, {p3x, p3y, p3z}
    );
}

ARSCITY_EXPORT(traffic_rebuild_agents)
int32_t traffic_rebuild_agents(int32_t targetCount, int32_t useTerrain) {
    return gTraffic.rebuildAgents(targetCount, useTerrain ? &gTerrain : nullptr);
}

ARSCITY_EXPORT(traffic_step)
void traffic_step(float dt, int32_t useTerrain, int32_t buildBeams) {
    gTraffic.step(dt, useTerrain ? &gTerrain : nullptr, buildBeams != 0);
}

ARSCITY_EXPORT(traffic_write_matrices)
void traffic_write_matrices(int32_t buildBeams) {
    gTraffic.writeOutputMatrices(buildBeams != 0);
}

ARSCITY_EXPORT(traffic_agent_count)
int32_t traffic_agent_count() {
    return gTraffic.agentCount;
}

ARSCITY_EXPORT(traffic_archetype_count)
int32_t traffic_archetype_count(int32_t archetypeIdx) {
    if (archetypeIdx < 0 || archetypeIdx >= arscity::simulation::VEHICLE_ARCHETYPE_COUNT) return 0;
    return gTraffic.archetypeCounts[archetypeIdx];
}

ARSCITY_EXPORT(traffic_body_matrices_ptr)
float* traffic_body_matrices_ptr(int32_t archetypeIdx) {
    if (archetypeIdx < 0 || archetypeIdx >= arscity::simulation::VEHICLE_ARCHETYPE_COUNT) return nullptr;
    return gTraffic.bodyMatrices[archetypeIdx];
}

ARSCITY_EXPORT(traffic_body_colors_ptr)
int32_t* traffic_body_colors_ptr(int32_t archetypeIdx) {
    if (archetypeIdx < 0 || archetypeIdx >= arscity::simulation::VEHICLE_ARCHETYPE_COUNT) return nullptr;
    return gTraffic.bodyColorIndices[archetypeIdx];
}

ARSCITY_EXPORT(traffic_shadow_matrices_ptr)
float* traffic_shadow_matrices_ptr() {
    return gTraffic.shadowMatrices;
}

ARSCITY_EXPORT(traffic_beam_matrices_ptr)
float* traffic_beam_matrices_ptr() {
    return gTraffic.beamMatrices;
}

ARSCITY_EXPORT(traffic_pos_x_ptr)
float* traffic_pos_x_ptr() { return gTraffic.agentPosX; }

ARSCITY_EXPORT(traffic_pos_y_ptr)
float* traffic_pos_y_ptr() { return gTraffic.agentPosY; }

ARSCITY_EXPORT(traffic_pos_z_ptr)
float* traffic_pos_z_ptr() { return gTraffic.agentPosZ; }

ARSCITY_EXPORT(traffic_pitch_ptr)
float* traffic_pitch_ptr() { return gTraffic.agentPitch; }

ARSCITY_EXPORT(traffic_dir_ptr)
int32_t* traffic_dir_ptr() { return gTraffic.agentDir; }

ARSCITY_EXPORT(traffic_kind_ptr)
int32_t* traffic_kind_ptr() { return gTraffic.agentKind; }

ARSCITY_EXPORT(traffic_set_time_of_day)
void traffic_set_time_of_day(float hour) { gTraffic.setTimeOfDay(hour); }

ARSCITY_EXPORT(traffic_set_signals_enabled)
void traffic_set_signals_enabled(int32_t enabled) { gTraffic.setSignalsEnabled(enabled); }

ARSCITY_EXPORT(traffic_signal_clock)
float traffic_signal_clock() { return gTraffic.signalClock; }

ARSCITY_EXPORT(traffic_node_signal_ptr)
uint8_t* traffic_node_signal_ptr() { return gTraffic.nodeSignalPhase; }

// ==================== PEDESTRIAN KERNEL C ABI ====================

ARSCITY_EXPORT(pedestrian_reset)
void pedestrian_reset() {
    gPedestrian.resetWorldData();
}

ARSCITY_EXPORT(pedestrian_add_walkable_edge)
int32_t pedestrian_add_walkable_edge(
    int32_t isPedestrianOnly,
    float width,
    float sidewalkWidth,
    float curbHeight,
    float length,
    float p0x, float p0y, float p0z,
    float p1x, float p1y, float p1z,
    float p2x, float p2y, float p2z,
    float p3x, float p3y, float p3z
) {
    return gPedestrian.addWalkableEdge(
        isPedestrianOnly, width, sidewalkWidth, curbHeight, length,
        {p0x, p0y, p0z}, {p1x, p1y, p1z}, {p2x, p2y, p2z}, {p3x, p3y, p3z}
    );
}

ARSCITY_EXPORT(pedestrian_add_exclusion_segment)
void pedestrian_add_exclusion_segment(float ax, float az, float bx, float bz, float halfWidth) {
    gPedestrian.addExclusionSegment(ax, az, bx, bz, halfWidth);
}

ARSCITY_EXPORT(pedestrian_add_exclusion_node)
void pedestrian_add_exclusion_node(float x, float z, float maxHalfWidth) {
    gPedestrian.addExclusionNode(x, z, maxHalfWidth);
}

ARSCITY_EXPORT(pedestrian_add_building_obb)
void pedestrian_add_building_obb(float x, float z, float rotationY, float width, float length) {
    gPedestrian.addBuildingOBB(x, z, rotationY, width, length);
}

ARSCITY_EXPORT(pedestrian_add_plaza)
void pedestrian_add_plaza(
    float ox, float oy, float oz,
    float axX, float axZ,
    float azX, float azZ,
    float spanX, float spanZ,
    float rotationY
) {
    gPedestrian.addPlazaZone(ox, oy, oz, axX, axZ, azX, azZ, spanX, spanZ, rotationY);
}

ARSCITY_EXPORT(pedestrian_rebuild_agents)
int32_t pedestrian_rebuild_agents(int32_t targetCount, int32_t useTerrain, int32_t umbrellasActive) {
    return gPedestrian.rebuildAgents(targetCount, useTerrain ? &gTerrain : nullptr, umbrellasActive != 0);
}

ARSCITY_EXPORT(pedestrian_step)
void pedestrian_step(float dt, int32_t useTerrain, int32_t umbrellasActive) {
    gPedestrian.step(dt, useTerrain ? &gTerrain : nullptr, umbrellasActive != 0);
}

ARSCITY_EXPORT(pedestrian_write_matrices)
void pedestrian_write_matrices(int32_t umbrellasActive) {
    gPedestrian.writeArticulatedMatrices(umbrellasActive != 0);
}

ARSCITY_EXPORT(pedestrian_agent_count)
int32_t pedestrian_agent_count() { return gPedestrian.agentCount; }

ARSCITY_EXPORT(pedestrian_umbrella_count)
int32_t pedestrian_umbrella_count() { return gPedestrian.umbrellaCount; }

ARSCITY_EXPORT(pedestrian_is_on_road)
int32_t pedestrian_is_on_road(float x, float z) {
    return gPedestrian.isPointOnRoadOrIntersection(x, z) ? 1 : 0;
}

ARSCITY_EXPORT(pedestrian_min_asphalt_margin)
float pedestrian_min_asphalt_margin(float x, float z) {
    return gPedestrian.getMinMarginOutsideAsphalt(x, z);
}

ARSCITY_EXPORT(pedestrian_torso_matrices_ptr)
float* pedestrian_torso_matrices_ptr() { return gPedestrian.torsoHeadMatrices; }

ARSCITY_EXPORT(pedestrian_left_thigh_matrices_ptr)
float* pedestrian_left_thigh_matrices_ptr() { return gPedestrian.leftThighMatrices; }

ARSCITY_EXPORT(pedestrian_left_calf_matrices_ptr)
float* pedestrian_left_calf_matrices_ptr() { return gPedestrian.leftCalfMatrices; }

ARSCITY_EXPORT(pedestrian_right_thigh_matrices_ptr)
float* pedestrian_right_thigh_matrices_ptr() { return gPedestrian.rightThighMatrices; }

ARSCITY_EXPORT(pedestrian_right_calf_matrices_ptr)
float* pedestrian_right_calf_matrices_ptr() { return gPedestrian.rightCalfMatrices; }

ARSCITY_EXPORT(pedestrian_left_arm_matrices_ptr)
float* pedestrian_left_arm_matrices_ptr() { return gPedestrian.leftArmMatrices; }

ARSCITY_EXPORT(pedestrian_right_arm_matrices_ptr)
float* pedestrian_right_arm_matrices_ptr() { return gPedestrian.rightArmMatrices; }

ARSCITY_EXPORT(pedestrian_umbrella_matrices_ptr)
float* pedestrian_umbrella_matrices_ptr() { return gPedestrian.umbrellaMatrices; }

ARSCITY_EXPORT(pedestrian_shirt_colors_ptr)
int32_t* pedestrian_shirt_colors_ptr() { return gPedestrian.agentShirtColorIdx; }

ARSCITY_EXPORT(pedestrian_pants_colors_ptr)
int32_t* pedestrian_pants_colors_ptr() { return gPedestrian.agentPantsColorIdx; }

ARSCITY_EXPORT(pedestrian_umbrella_colors_ptr)
int32_t* pedestrian_umbrella_colors_ptr() { return gPedestrian.umbrellaColorIndices; }

ARSCITY_EXPORT(pedestrian_pos_x_ptr)
float* pedestrian_pos_x_ptr() { return gPedestrian.agentPosX; }

ARSCITY_EXPORT(pedestrian_pos_y_ptr)
float* pedestrian_pos_y_ptr() { return gPedestrian.agentPosY; }

ARSCITY_EXPORT(pedestrian_pos_z_ptr)
float* pedestrian_pos_z_ptr() { return gPedestrian.agentPosZ; }

ARSCITY_EXPORT(pedestrian_cur_speed_ptr)
float* pedestrian_cur_speed_ptr() { return gPedestrian.agentCurSpeed; }

ARSCITY_EXPORT(pedestrian_set_time_of_day)
void pedestrian_set_time_of_day(float hour) { gPedestrian.setTimeOfDay(hour); }

ARSCITY_EXPORT(pedestrian_set_signal_clock)
void pedestrian_set_signal_clock(float clockSec) { gPedestrian.setSignalClock(clockSec); }

ARSCITY_EXPORT(pedestrian_gathering_ptr)
uint8_t* pedestrian_gathering_ptr() { return gPedestrian.agentGathering; }

// ==================== V6: 2D FLOOD SIMULATION KERNEL C ABI ====================

ARSCITY_EXPORT(flood_grid_dim)
int32_t flood_grid_dim() { return arscity::simulation::FLOOD_GRID_DIM; }

ARSCITY_EXPORT(flood_configure)
void flood_configure(float worldSizeM) { gFlood.configure(worldSizeM); }

ARSCITY_EXPORT(flood_sync_ground_from_terrain)
void flood_sync_ground_from_terrain() { gFlood.syncGroundFromTerrain(&gTerrain); }

ARSCITY_EXPORT(flood_reset_hydrology)
void flood_reset_hydrology() { gFlood.resetHydrologyModifiers(); }

ARSCITY_EXPORT(flood_apply_lot_kdh)
void flood_apply_lot_kdh(float cx, float cz, float halfW, float halfL, float kdhRatio) {
    gFlood.applyLotKdhModifier(cx, cz, halfW, halfL, kdhRatio);
}

ARSCITY_EXPORT(flood_add_drainage_corridor)
void flood_add_drainage_corridor(float ax, float az, float bx, float bz, float radiusM, float drainRate) {
    gFlood.addDrainageCorridor(ax, az, bx, bz, radiusM, drainRate);
}

ARSCITY_EXPORT(flood_clear_water)
void flood_clear_water() { gFlood.clearWater(); }

ARSCITY_EXPORT(flood_step)
void flood_step(float dtSec, float rainfallMmHr, float drainageMultiplier) {
    gFlood.step(dtSec, rainfallMmHr, drainageMultiplier);
}

ARSCITY_EXPORT(flood_depth_at)
float flood_depth_at(float worldX, float worldZ) { return gFlood.getWaterDepthAt(worldX, worldZ); }

ARSCITY_EXPORT(flood_depths_ptr)
float* flood_depths_ptr() { return gFlood.waterDepth; }

ARSCITY_EXPORT(flood_ground_ptr)
float* flood_ground_ptr() { return gFlood.groundY; }

ARSCITY_EXPORT(flood_out_max_depth)
float flood_out_max_depth() { return gFlood.outMaxDepthM; }

ARSCITY_EXPORT(flood_out_flooded_area)
float flood_out_flooded_area() { return gFlood.outFloodedAreaM2; }

ARSCITY_EXPORT(flood_out_volume)
float flood_out_volume() { return gFlood.outTotalVolumeM3; }

ARSCITY_EXPORT(flood_out_cell_count)
int32_t flood_out_cell_count() { return gFlood.outFloodedCellCount; }

// ==================== PBR TEXTURE KERNEL C ABI (FASE 2) ====================

ARSCITY_EXPORT(pbr_max_dim)
int32_t pbr_max_dim() { return arscity::textures::MAX_PBR_DIM; }

ARSCITY_EXPORT(pbr_height_in_ptr)
float* pbr_height_in_ptr() { return gPbr.heightIn; }

ARSCITY_EXPORT(pbr_height_smoothed_ptr)
float* pbr_height_smoothed_ptr() { return gPbr.heightSmoothed; }

ARSCITY_EXPORT(pbr_normal_rgba_ptr)
uint8_t* pbr_normal_rgba_ptr() { return gPbr.normalRGBA; }

ARSCITY_EXPORT(pbr_ao_rgba_ptr)
uint8_t* pbr_ao_rgba_ptr() { return gPbr.aoRGBA; }

ARSCITY_EXPORT(pbr_rough_rgba_ptr)
uint8_t* pbr_rough_rgba_ptr() { return gPbr.roughRGBA; }

ARSCITY_EXPORT(pbr_height_rgba_ptr)
uint8_t* pbr_height_rgba_ptr() { return gPbr.heightRGBA; }

ARSCITY_EXPORT(pbr_synthesize_maps)
void pbr_synthesize_maps(
    int32_t w,
    int32_t h,
    float normalStrength,
    int32_t blurPasses,
    int32_t inputIs255Range
) {
    gPbr.synthesizePbrMaps(w, h, normalStrength, blurPasses, inputIs255Range);
}

// ==================== URBAN PHYSICS ANALYSIS KERNEL C ABI (FASE 2) ====================

ARSCITY_EXPORT(analysis_reset)
void analysis_reset() { gAnalysis.reset(); }

ARSCITY_EXPORT(analysis_add_building)
int32_t analysis_add_building(
    float x, float z,
    float width, float length,
    float rotationY,
    float heightM,
    float totalFloorArea,
    float roofOverhang,
    float gsbFrontM,
    float commercialEmissionDba,
    float doorOpenRatio,
    float riverCoolingBonusC,
    int32_t hasCrossVent,
    int32_t isCommercial,
    int32_t isJogloOrHall
) {
    arscity::analysis::AnalysisBuilding b{};
    b.x = x; b.z = z;
    b.width = width; b.length = length;
    b.rotationY = rotationY;
    b.heightM = heightM;
    b.totalFloorArea = totalFloorArea;
    b.roofOverhang = roofOverhang;
    b.gsbFrontM = gsbFrontM;
    b.commercialEmissionDba = commercialEmissionDba;
    b.doorOpenRatio = doorOpenRatio;
    b.riverCoolingBonusC = riverCoolingBonusC;
    b.hasCrossVent = hasCrossVent ? 1 : 0;
    b.isCommercial = isCommercial ? 1 : 0;
    b.isJogloOrHall = isJogloOrHall ? 1 : 0;
    return gAnalysis.addBuilding(b);
}

ARSCITY_EXPORT(analysis_add_road)
int32_t analysis_add_road(float midX, float midZ, float width, float baseEmissionDba) {
    return gAnalysis.addRoad(midX, midZ, width, baseEmissionDba);
}

ARSCITY_EXPORT(analysis_add_tree)
int32_t analysis_add_tree(float x, float z, float specificCoolingC, float denseAcousticDba, int32_t isShadeTree) {
    return gAnalysis.addTree(x, z, specificCoolingC, denseAcousticDba, isShadeTree ? 1 : 0);
}

ARSCITY_EXPORT(analysis_add_lot)
int32_t analysis_add_lot(float x, float z, float kdhPercent, float kdbPercent) {
    return gAnalysis.addLot(x, z, kdhPercent, kdbPercent);
}

ARSCITY_EXPORT(analysis_detect_inundations)
int32_t analysis_detect_inundations(float halfSize, float step, float weightedC) {
    return gAnalysis.detectTopographicInundations(&gTerrain, halfSize, step, weightedC);
}

ARSCITY_EXPORT(analysis_inun_x_ptr)
float* analysis_inun_x_ptr() { return gAnalysis.inunX; }

ARSCITY_EXPORT(analysis_inun_y_ptr)
float* analysis_inun_y_ptr() { return gAnalysis.inunY; }

ARSCITY_EXPORT(analysis_inun_z_ptr)
float* analysis_inun_z_ptr() { return gAnalysis.inunZ; }

ARSCITY_EXPORT(analysis_inun_depth_ptr)
float* analysis_inun_depth_ptr() { return gAnalysis.inunDepthM; }

ARSCITY_EXPORT(analysis_inun_risk_ptr)
int32_t* analysis_inun_risk_ptr() { return gAnalysis.inunRiskCode; }

ARSCITY_EXPORT(analysis_evaluate_acoustics)
void analysis_evaluate_acoustics() { gAnalysis.evaluateAcousticsBatch(); }

ARSCITY_EXPORT(analysis_ac_road_ptr)
float* analysis_ac_road_ptr() { return gAnalysis.acRoadDba; }

ARSCITY_EXPORT(analysis_ac_activity_ptr)
float* analysis_ac_activity_ptr() { return gAnalysis.acActivityDba; }

ARSCITY_EXPORT(analysis_ac_gsb_ptr)
float* analysis_ac_gsb_ptr() { return gAnalysis.acGsbAttenDba; }

ARSCITY_EXPORT(analysis_ac_tree_ptr)
float* analysis_ac_tree_ptr() { return gAnalysis.acTreeBufferDba; }

ARSCITY_EXPORT(analysis_ac_outdoor_ptr)
float* analysis_ac_outdoor_ptr() { return gAnalysis.acReceivedOutdoorDba; }

ARSCITY_EXPORT(analysis_ac_damping_ptr)
float* analysis_ac_damping_ptr() { return gAnalysis.acFacadeDampingDba; }

ARSCITY_EXPORT(analysis_ac_indoor_ptr)
float* analysis_ac_indoor_ptr() { return gAnalysis.acIndoorDba; }

ARSCITY_EXPORT(analysis_ac_status_ptr)
int32_t* analysis_ac_status_ptr() { return gAnalysis.acStatusCode; }

ARSCITY_EXPORT(analysis_ac_dilemma_ptr)
uint8_t* analysis_ac_dilemma_ptr() { return gAnalysis.acDilemmaFlag; }

ARSCITY_EXPORT(analysis_evaluate_thermal)
void analysis_evaluate_thermal(float outdoorBaselineTempC) {
    gAnalysis.evaluateThermalBatch(outdoorBaselineTempC);
}

ARSCITY_EXPORT(analysis_th_indoor_ptr)
float* analysis_th_indoor_ptr() { return gAnalysis.thIndoorTempC; }

ARSCITY_EXPORT(analysis_th_cool_ptr)
float* analysis_th_cool_ptr() { return gAnalysis.thNeighborhoodCoolingC; }

ARSCITY_EXPORT(analysis_th_heat_ptr)
float* analysis_th_heat_ptr() { return gAnalysis.thNeighborhoodHeatC; }

ARSCITY_EXPORT(analysis_th_runoff_ptr)
float* analysis_th_runoff_ptr() { return gAnalysis.thRunoffSurplus; }

ARSCITY_EXPORT(analysis_th_water_aid_ptr)
float* analysis_th_water_aid_ptr() { return gAnalysis.thWaterAid; }

ARSCITY_EXPORT(analysis_th_ac_kw_ptr)
float* analysis_th_ac_kw_ptr() { return gAnalysis.thAcPowerKw; }

ARSCITY_EXPORT(analysis_th_ac_cost_ptr)
float* analysis_th_ac_cost_ptr() { return gAnalysis.thMonthlyAcCostIdr; }

ARSCITY_EXPORT(analysis_th_vent_score_ptr)
int32_t* analysis_th_vent_score_ptr() { return gAnalysis.thCrossVentScore; }

ARSCITY_EXPORT(analysis_th_shade_ptr)
uint8_t* analysis_th_shade_ptr() { return gAnalysis.thHasShadeTrees; }

ARSCITY_EXPORT(analysis_evaluate_solar)
void analysis_evaluate_solar(
    float sunDirX,
    float sunDirY,
    float sunDirZ,
    float sunAltitudeRad,
    float sunIntensity,
    int32_t isDaylight
) {
    gAnalysis.evaluateSolarBatch(sunDirX, sunDirY, sunDirZ, sunAltitudeRad, sunIntensity, isDaylight);
}

ARSCITY_EXPORT(analysis_sol_north_ptr)
float* analysis_sol_north_ptr() { return gAnalysis.solNorthScore; }

ARSCITY_EXPORT(analysis_sol_south_ptr)
float* analysis_sol_south_ptr() { return gAnalysis.solSouthScore; }

ARSCITY_EXPORT(analysis_sol_east_ptr)
float* analysis_sol_east_ptr() { return gAnalysis.solEastScore; }

ARSCITY_EXPORT(analysis_sol_west_ptr)
float* analysis_sol_west_ptr() { return gAnalysis.solWestScore; }

ARSCITY_EXPORT(analysis_sol_comfort_ptr)
float* analysis_sol_comfort_ptr() { return gAnalysis.solComfortScore; }

ARSCITY_EXPORT(analysis_sol_shadow_ptr)
float* analysis_sol_shadow_ptr() { return gAnalysis.solShadowLenM; }

// ==================== SPATIAL ZONING GEOMETRY KERNEL C ABI (FASE 2) ====================

ARSCITY_EXPORT(zoning_reset)
void zoning_reset() { gZoning.reset(); }

ARSCITY_EXPORT(zoning_add_existing_obb)
int32_t zoning_add_existing_obb(float cx, float cz, float width, float length, float rotationY, float padMargin) {
    return gZoning.addExistingOBB(cx, cz, width, length, rotationY, padMargin);
}

ARSCITY_EXPORT(zoning_add_road_seg)
void zoning_add_road_seg(float ax, float az, float bx, float bz, float halfWidth) {
    gZoning.addRoadSegment(ax, az, bx, bz, halfWidth);
}

ARSCITY_EXPORT(zoning_clear_candidates)
void zoning_clear_candidates() { gZoning.clearCandidates(); }

ARSCITY_EXPORT(zoning_add_candidate_obb)
int32_t zoning_add_candidate_obb(float cx, float cz, float width, float length, float rotationY, float gsbMargin) {
    return gZoning.addCandidateOBB(cx, cz, width, length, rotationY, gsbMargin);
}

ARSCITY_EXPORT(zoning_check_candidates_batch)
int32_t zoning_check_candidates_batch() { return gZoning.checkCandidatesBatch(); }

ARSCITY_EXPORT(zoning_candidate_flags_ptr)
int32_t* zoning_candidate_flags_ptr() { return gZoning.candidateFlags; }

ARSCITY_EXPORT(zoning_poly_verts_ptr)
float* zoning_poly_verts_ptr() { return gZoning.polyVerts; }

ARSCITY_EXPORT(zoning_compute_poly_area_centroid)
void zoning_compute_poly_area_centroid(int32_t vertCount) { gZoning.computePolygonAreaAndCentroid(vertCount); }

ARSCITY_EXPORT(zoning_poly_area)
float zoning_poly_area() { return gZoning.polyOutArea; }

ARSCITY_EXPORT(zoning_poly_centroid_x)
float zoning_poly_centroid_x() { return gZoning.polyOutCentroidX; }

ARSCITY_EXPORT(zoning_poly_centroid_z)
float zoning_poly_centroid_z() { return gZoning.polyOutCentroidZ; }

ARSCITY_EXPORT(zoning_point_in_poly)
int32_t zoning_point_in_poly(float px, float pz, int32_t vertCount) {
    return gZoning.isPointInPolygon(px, pz, vertCount) ? 1 : 0;
}

ARSCITY_EXPORT(zoning_clear_lots)
void zoning_clear_lots() { gZoning.clearLots(); }

ARSCITY_EXPORT(zoning_add_lot_input)
int32_t zoning_add_lot_input(
    float lotAreaM2,
    float footprintAreaM2,
    float totalFloorAreaM2,
    float greenAreaM2,
    float maxKdbRatio,
    float maxKlb,
    float minKdhRatio
) {
    return gZoning.addLotComplianceInput({
        lotAreaM2, footprintAreaM2, totalFloorAreaM2, greenAreaM2,
        maxKdbRatio, maxKlb, minKdhRatio
    });
}

ARSCITY_EXPORT(zoning_evaluate_lots_batch)
int32_t zoning_evaluate_lots_batch() { return gZoning.evaluateLotsComplianceBatch(); }

ARSCITY_EXPORT(zoning_lot_kdb_ptr)
float* zoning_lot_kdb_ptr() { return gZoning.lotKdbPct; }

ARSCITY_EXPORT(zoning_lot_klb_ptr)
float* zoning_lot_klb_ptr() { return gZoning.lotKlbActual; }

ARSCITY_EXPORT(zoning_lot_kdh_ptr)
float* zoning_lot_kdh_ptr() { return gZoning.lotKdhPct; }

ARSCITY_EXPORT(zoning_lot_violation_ptr)
int32_t* zoning_lot_violation_ptr() { return gZoning.lotViolationMask; }

// ==================== STAGE 4: LOT-BUILDING SPATIAL & GSB KERNEL C ABI ====================

ARSCITY_EXPORT(zoning_spatial_reset)
void zoning_spatial_reset() { gZoning.resetSpatialEval(); }

ARSCITY_EXPORT(zoning_spatial_lot_verts_ptr)
float* zoning_spatial_lot_verts_ptr() { return gZoning.spatialLotVerts; }

ARSCITY_EXPORT(zoning_spatial_bld_verts_ptr)
float* zoning_spatial_bld_verts_ptr() { return gZoning.spatialBldVerts; }

ARSCITY_EXPORT(zoning_spatial_add_lot)
int32_t zoning_spatial_add_lot(
    int32_t vertOffset,
    int32_t vertCount,
    int32_t frontIdx,
    int32_t rearIdx,
    int32_t side0Idx,
    int32_t side1Idx,
    int32_t isParking
) {
    return gZoning.addSpatialLot(vertOffset, vertCount, frontIdx, rearIdx, side0Idx, side1Idx, isParking);
}

ARSCITY_EXPORT(zoning_spatial_add_bld)
int32_t zoning_spatial_add_bld(
    int32_t vertOffset,
    int32_t vertCount,
    float cx,
    float cz,
    float groundArea,
    float totalFloorArea,
    int32_t floorCount
) {
    return gZoning.addSpatialBuilding(vertOffset, vertCount, cx, cz, groundArea, totalFloorArea, floorCount);
}

ARSCITY_EXPORT(zoning_spatial_evaluate_batch)
int32_t zoning_spatial_evaluate_batch() { return gZoning.evaluateLotsSpatialBatch(); }

ARSCITY_EXPORT(zoning_spatial_match_bld_ptr)
int32_t* zoning_spatial_match_bld_ptr() { return gZoning.spatialMatchBldIdx; }

ARSCITY_EXPORT(zoning_spatial_match_oob_ptr)
uint8_t* zoning_spatial_match_oob_ptr() { return gZoning.spatialMatchOobFlag; }

ARSCITY_EXPORT(zoning_spatial_lot_offset_ptr)
int32_t* zoning_spatial_lot_offset_ptr() { return gZoning.spatialLotMatchOffset; }

ARSCITY_EXPORT(zoning_spatial_lot_count_ptr)
int32_t* zoning_spatial_lot_count_ptr() { return gZoning.spatialLotMatchCount; }

ARSCITY_EXPORT(zoning_spatial_lot_ground_ptr)
float* zoning_spatial_lot_ground_ptr() { return gZoning.spatialLotGroundArea; }

ARSCITY_EXPORT(zoning_spatial_lot_floor_ptr)
float* zoning_spatial_lot_floor_ptr() { return gZoning.spatialLotTotalFloorArea; }

ARSCITY_EXPORT(zoning_spatial_lot_max_floors_ptr)
int32_t* zoning_spatial_lot_max_floors_ptr() { return gZoning.spatialLotHighestFloor; }

ARSCITY_EXPORT(zoning_spatial_lot_gsb_front_ptr)
float* zoning_spatial_lot_gsb_front_ptr() { return gZoning.spatialLotMinGsbFront; }

ARSCITY_EXPORT(zoning_spatial_lot_gsb_side_ptr)
float* zoning_spatial_lot_gsb_side_ptr() { return gZoning.spatialLotMinGsbSide; }

ARSCITY_EXPORT(zoning_spatial_lot_gsb_rear_ptr)
float* zoning_spatial_lot_gsb_rear_ptr() { return gZoning.spatialLotMinGsbRear; }

// ==================== ROAD GEOMETRY KERNEL C ABI (FASE 3) ====================

ARSCITY_EXPORT(road_max_samples)
int32_t road_max_samples() { return arscity::roads::MAX_ROAD_SAMPLES; }

ARSCITY_EXPORT(road_raw_ground_y_ptr)
float* road_raw_ground_y_ptr() { return gRoads.rawGroundY; }

ARSCITY_EXPORT(road_distances_ptr)
float* road_distances_ptr() { return gRoads.distances; }

ARSCITY_EXPORT(road_effective_ground_y_ptr)
float* road_effective_ground_y_ptr() { return gRoads.effectiveGroundY; }

ARSCITY_EXPORT(road_is_bridge_ptr)
int32_t* road_is_bridge_ptr() { return gRoads.isBridgeSample; }

ARSCITY_EXPORT(road_is_abutment_ptr)
int32_t* road_is_abutment_ptr() { return gRoads.isAbutmentSample; }

ARSCITY_EXPORT(road_ramp_blend_ptr)
float* road_ramp_blend_ptr() { return gRoads.rampBlendFactor; }

ARSCITY_EXPORT(road_base_y_ptr)
float* road_base_y_ptr() { return gRoads.roadBaseY; }

ARSCITY_EXPORT(road_ribbon_positions_ptr)
float* road_ribbon_positions_ptr() { return gRoads.ribbonPositions; }

ARSCITY_EXPORT(road_ribbon_uvs_ptr)
float* road_ribbon_uvs_ptr() { return gRoads.ribbonUvs; }

ARSCITY_EXPORT(road_center_x_ptr)
float* road_center_x_ptr() { return gRoads.centerX; }

ARSCITY_EXPORT(road_center_z_ptr)
float* road_center_z_ptr() { return gRoads.centerZ; }

ARSCITY_EXPORT(road_tan_x_ptr)
float* road_tan_x_ptr() { return gRoads.tanX; }

ARSCITY_EXPORT(road_tan_z_ptr)
float* road_tan_z_ptr() { return gRoads.tanZ; }

ARSCITY_EXPORT(road_norm_x_ptr)
float* road_norm_x_ptr() { return gRoads.normX; }

ARSCITY_EXPORT(road_norm_z_ptr)
float* road_norm_z_ptr() { return gRoads.normZ; }

ARSCITY_EXPORT(road_total_arc_len)
float road_total_arc_len() { return gRoads.totalArcLen; }

ARSCITY_EXPORT(road_compute_bridge_ramp_profile)
int32_t road_compute_bridge_ramp_profile(int32_t count, float abutmentRampLengthM) {
    return gRoads.computeBridgeAndRampProfile(count, abutmentRampLengthM);
}

ARSCITY_EXPORT(road_tessellate_carriageway_ribbon)
int32_t road_tessellate_carriageway_ribbon(
    int32_t useTerrain,
    float p0x, float p0z,
    float p1x, float p1z,
    float p2x, float p2z,
    float p3x, float p3z,
    float roadWidth,
    int32_t requestedSegments,
    float abutmentRampLengthM,
    int32_t hasStartJunction,
    float startJunctionY,
    int32_t hasEndJunction,
    float endJunctionY
) {
    return gRoads.tessellateCarriagewayRibbon(
        useTerrain ? &gTerrain : nullptr,
        p0x, p0z, p1x, p1z, p2x, p2z, p3x, p3z,
        roadWidth, requestedSegments, abutmentRampLengthM,
        hasStartJunction, startJunctionY, hasEndJunction, endJunctionY
    );
}

// ==================== PHYSICS & SPATIAL LOD KERNEL C ABI (FASE 3) ====================

ARSCITY_EXPORT(phys_reset_colliders)
void phys_reset_colliders(float cellSize) {
    gPhysicsLod.resetColliders(cellSize);
}

ARSCITY_EXPORT(phys_add_furniture_collider)
int32_t phys_add_furniture_collider(
    int32_t itemId,
    int32_t floorIndex,
    float localX,
    float localZ,
    float baseY,
    float height,
    float width,
    float depth,
    float rotationY
) {
    return gPhysicsLod.addFurnitureCollider(
        itemId, floorIndex, localX, localZ, baseY, height, width, depth, rotationY
    );
}

ARSCITY_EXPORT(phys_test_furniture_move_local)
int32_t phys_test_furniture_move_local(
    float curLocalX,
    float curLocalZ,
    float nextLocalX,
    float nextLocalZ,
    float playerFeetLocalY,
    int32_t currentFloor,
    int32_t ignoredItemId,
    float playerRadius
) {
    return gPhysicsLod.testFurnitureMoveLocal2D(
        curLocalX, curLocalZ, nextLocalX, nextLocalZ,
        playerFeetLocalY, currentFloor, ignoredItemId, playerRadius
    );
}

ARSCITY_EXPORT(phys_resolve_furniture_slide_world)
int32_t phys_resolve_furniture_slide_world(
    float bldXWorld,
    float bldZWorld,
    float bldRotY,
    float curWorldX,
    float curWorldZ,
    float dx,
    float dz,
    float playerFeetLocalY,
    int32_t currentFloor,
    int32_t ignoredItemId,
    float playerRadius
) {
    return gPhysicsLod.resolveFurnitureSlideWorld2D(
        bldXWorld, bldZWorld, bldRotY, curWorldX, curWorldZ,
        dx, dz, playerFeetLocalY, currentFloor, ignoredItemId, playerRadius
    );
}

ARSCITY_EXPORT(phys_slide_dx)
float phys_slide_dx() { return gPhysicsLod.outSlideDx; }

ARSCITY_EXPORT(phys_slide_dz)
float phys_slide_dz() { return gPhysicsLod.outSlideDz; }

ARSCITY_EXPORT(lod_reset_buildings)
void lod_reset_buildings() { gPhysicsLod.resetLodBuildings(); }

ARSCITY_EXPORT(lod_add_building)
int32_t lod_add_building(
    float x,
    float z,
    float width,
    float length,
    float rotationY,
    int32_t prevZone,
    int32_t flags
) {
    return gPhysicsLod.addLodBuilding(x, z, width, length, rotationY, prevZone, flags);
}

ARSCITY_EXPORT(lod_evaluate_batch)
void lod_evaluate_batch(
    float camX,
    float camZ,
    int32_t isFirstPerson,
    int32_t hasIndoorHost,
    int32_t isXRayActive
) {
    gPhysicsLod.evaluateLodBatch(camX, camZ, isFirstPerson, hasIndoorHost, isXRayActive);
}

ARSCITY_EXPORT(lod_out_dist_ptr)
float* lod_out_dist_ptr() { return gPhysicsLod.outDist; }

ARSCITY_EXPORT(lod_out_zone_ptr)
int32_t* lod_out_zone_ptr() { return gPhysicsLod.outZone; }

ARSCITY_EXPORT(lod_out_vis_flags_ptr)
int32_t* lod_out_vis_flags_ptr() { return gPhysicsLod.outVisFlags; }

ARSCITY_EXPORT(lod_out_count_z0)
int32_t lod_out_count_z0() { return gPhysicsLod.outCountZ0; }

ARSCITY_EXPORT(lod_out_count_z1)
int32_t lod_out_count_z1() { return gPhysicsLod.outCountZ1; }

ARSCITY_EXPORT(lod_out_count_z2)
int32_t lod_out_count_z2() { return gPhysicsLod.outCountZ2; }

// ==================== SUBDIVISION & AESTHETICS KERNEL C ABI (FASE 3) ====================

ARSCITY_EXPORT(subdiv_generate_district_parcels)
int32_t subdiv_generate_district_parcels(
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
) {
    return gAesthetics.generateDistrictParcels(
        originX, originZ, blockWidthM, blockDepthM, rotationY,
        topologyType, lotWidthM, lotDepthM, roadWidthM, baseGsbM,
        baseFloors, maxFloors, zoneCode, seed
    );
}

ARSCITY_EXPORT(subdiv_parcel_count)
int32_t subdiv_parcel_count() { return gAesthetics.parcelCount; }

ARSCITY_EXPORT(subdiv_cx_ptr)
float* subdiv_cx_ptr() { return gAesthetics.parcelCx; }

ARSCITY_EXPORT(subdiv_cz_ptr)
float* subdiv_cz_ptr() { return gAesthetics.parcelCz; }

ARSCITY_EXPORT(subdiv_width_ptr)
float* subdiv_width_ptr() { return gAesthetics.parcelWidth; }

ARSCITY_EXPORT(subdiv_depth_ptr)
float* subdiv_depth_ptr() { return gAesthetics.parcelDepth; }

ARSCITY_EXPORT(subdiv_rot_ptr)
float* subdiv_rot_ptr() { return gAesthetics.parcelRotY; }

ARSCITY_EXPORT(subdiv_gsb_ptr)
float* subdiv_gsb_ptr() { return gAesthetics.parcelGsbM; }

ARSCITY_EXPORT(subdiv_area_ptr)
float* subdiv_area_ptr() { return gAesthetics.parcelAreaM2; }

ARSCITY_EXPORT(subdiv_floors_ptr)
int32_t* subdiv_floors_ptr() { return gAesthetics.parcelFloors; }

ARSCITY_EXPORT(subdiv_zone_ptr)
int32_t* subdiv_zone_ptr() { return gAesthetics.parcelZoneCode; }

ARSCITY_EXPORT(aesthetic_reset_corridors)
void aesthetic_reset_corridors() { gAesthetics.resetCorridors(); }

ARSCITY_EXPORT(aesthetic_add_corridor)
int32_t aesthetic_add_corridor(
    float avgHeightM,
    float streetWidthM,
    int32_t hasTrees,
    int32_t zoneType,
    float buildingFrontageM,
    float lotFrontageM,
    int32_t identicalCount,
    int32_t areIdentical
) {
    return gAesthetics.addCorridor(
        avgHeightM, streetWidthM, hasTrees, zoneType,
        buildingFrontageM, lotFrontageM, identicalCount, areIdentical
    );
}

ARSCITY_EXPORT(aesthetic_append_row_floor)
int32_t aesthetic_append_row_floor(int32_t corridorIdx, int32_t floors) {
    return gAesthetics.appendCorridorRowFloor(corridorIdx, floors);
}

ARSCITY_EXPORT(aesthetic_append_setback)
int32_t aesthetic_append_setback(int32_t corridorIdx, float setbackM) {
    return gAesthetics.appendCorridorSetback(corridorIdx, setbackM);
}

ARSCITY_EXPORT(aesthetic_evaluate_corridors_batch)
int32_t aesthetic_evaluate_corridors_batch() { return gAesthetics.evaluateCorridorsBatch(); }

ARSCITY_EXPORT(aesthetic_out_hw_ptr)
float* aesthetic_out_hw_ptr() { return gAesthetics.outHwRatio; }

ARSCITY_EXPORT(aesthetic_out_status_ptr)
int32_t* aesthetic_out_status_ptr() { return gAesthetics.outStatusCode; }

ARSCITY_EXPORT(aesthetic_out_wall_ptr)
float* aesthetic_out_wall_ptr() { return gAesthetics.outWallContinuity; }

ARSCITY_EXPORT(aesthetic_out_height_score_ptr)
int32_t* aesthetic_out_height_score_ptr() { return gAesthetics.outHeightVarScore; }

ARSCITY_EXPORT(aesthetic_out_setback_score_ptr)
int32_t* aesthetic_out_setback_score_ptr() { return gAesthetics.outSetbackScore; }

ARSCITY_EXPORT(aesthetic_out_overall_ptr)
int32_t* aesthetic_out_overall_ptr() { return gAesthetics.outOverallScore; }

ARSCITY_EXPORT(aesthetic_out_warn_mask_ptr)
int32_t* aesthetic_out_warn_mask_ptr() { return gAesthetics.outWarningMask; }

// ==================== BIOME FLORA SPAWNER C ABI ====================

ARSCITY_EXPORT(flora_reset)
void flora_reset() { gFlora.reset(); }

ARSCITY_EXPORT(flora_add_road_seg)
int32_t flora_add_road_seg(float ax, float az, float bx, float bz, float exclRadius) {
    return gFlora.addRoadSegment(ax, az, bx, bz, exclRadius);
}

ARSCITY_EXPORT(flora_add_road_circle)
int32_t flora_add_road_circle(float x, float z, float radius) {
    return gFlora.addRoadCircle(x, z, radius);
}

ARSCITY_EXPORT(flora_add_building)
int32_t flora_add_building(float x, float z, float width, float length, float rotationY) {
    return gFlora.addBuilding(x, z, width, length, rotationY);
}

ARSCITY_EXPORT(flora_add_lot)
int32_t flora_add_lot(float x, float z, float width, float length, float rotationY) {
    return gFlora.addLot(x, z, width, length, rotationY);
}

ARSCITY_EXPORT(flora_add_river_seg)
int32_t flora_add_river_seg(float ax, float az, float bx, float bz, float halfWidth) {
    return gFlora.addRiverSegment(ax, az, bx, bz, halfWidth);
}

ARSCITY_EXPORT(flora_add_existing_tree)
int32_t flora_add_existing_tree(float x, float z) {
    return gFlora.addExistingTree(x, z);
}

ARSCITY_EXPORT(flora_populate_region)
int32_t flora_populate_region(float minX, float maxX, float minZ, float maxZ) {
    return gFlora.populateRegion(&gTerrain, minX, maxX, minZ, maxZ);
}

ARSCITY_EXPORT(flora_out_x_ptr)
float* flora_out_x_ptr() { return gFlora.outX; }

ARSCITY_EXPORT(flora_out_y_ptr)
float* flora_out_y_ptr() { return gFlora.outY; }

ARSCITY_EXPORT(flora_out_z_ptr)
float* flora_out_z_ptr() { return gFlora.outZ; }

ARSCITY_EXPORT(flora_out_rot_y_ptr)
float* flora_out_rot_y_ptr() { return gFlora.outRotY; }

ARSCITY_EXPORT(flora_out_scale_ptr)
float* flora_out_scale_ptr() { return gFlora.outScale; }

ARSCITY_EXPORT(flora_out_species_ptr)
uint8_t* flora_out_species_ptr() { return gFlora.outSpecies; }

ARSCITY_EXPORT(flora_out_palms_count)
int32_t flora_out_palms_count() { return gFlora.outPalmsCount; }

ARSCITY_EXPORT(flora_out_lowland_count)
int32_t flora_out_lowland_count() { return gFlora.outLowlandCount; }

ARSCITY_EXPORT(flora_out_pines_count)
int32_t flora_out_pines_count() { return gFlora.outPinesCount; }

// ==================== STAGE 3: ROAD SPATIAL KERNEL C ABI ====================

ARSCITY_EXPORT(road_spatial_reset)
void road_spatial_reset() { gRoadSpatial.reset(); }

ARSCITY_EXPORT(road_spatial_add_cubic_edge)
int32_t road_spatial_add_cubic_edge(
    float p0x, float p0z,
    float p1x, float p1z,
    float p2x, float p2z,
    float p3x, float p3z,
    float edgeLength,
    float asphaltHalfW,
    float corridorHalfW
) {
    return gRoadSpatial.addCubicEdge(
        p0x, p0z, p1x, p1z, p2x, p2z, p3x, p3z,
        edgeLength, asphaltHalfW, corridorHalfW
    );
}

ARSCITY_EXPORT(road_spatial_add_linear_edge)
int32_t road_spatial_add_linear_edge(
    float ax, float az,
    float bx, float bz,
    float asphaltHalfW,
    float corridorHalfW
) {
    return gRoadSpatial.addLinearEdge(ax, az, bx, bz, asphaltHalfW, corridorHalfW);
}

ARSCITY_EXPORT(road_spatial_query_nearest)
int32_t road_spatial_query_nearest(
    float px,
    float pz,
    int32_t excludeEdgeSlot,
    float maxDist
) {
    return gRoadSpatial.queryNearestSample(px, pz, excludeEdgeSlot, maxDist);
}

ARSCITY_EXPORT(road_spatial_out_dist)
float road_spatial_out_dist() { return gRoadSpatial.outDist; }

ARSCITY_EXPORT(road_spatial_out_proj_x)
float road_spatial_out_proj_x() { return gRoadSpatial.outProjX; }

ARSCITY_EXPORT(road_spatial_out_proj_z)
float road_spatial_out_proj_z() { return gRoadSpatial.outProjZ; }

ARSCITY_EXPORT(road_spatial_out_norm_x)
float road_spatial_out_norm_x() { return gRoadSpatial.outNormX; }

ARSCITY_EXPORT(road_spatial_out_norm_z)
float road_spatial_out_norm_z() { return gRoadSpatial.outNormZ; }

ARSCITY_EXPORT(road_spatial_out_tan_x)
float road_spatial_out_tan_x() { return gRoadSpatial.outTanX; }

ARSCITY_EXPORT(road_spatial_out_tan_z)
float road_spatial_out_tan_z() { return gRoadSpatial.outTanZ; }

ARSCITY_EXPORT(road_spatial_out_t)
float road_spatial_out_t() { return gRoadSpatial.outT; }

ARSCITY_EXPORT(road_spatial_out_angle)
float road_spatial_out_angle() { return gRoadSpatial.outAngle; }

ARSCITY_EXPORT(road_spatial_out_asphalt_hw)
float road_spatial_out_asphalt_hw() { return gRoadSpatial.outAsphaltHalfW; }

ARSCITY_EXPORT(road_spatial_out_corridor_hw)
float road_spatial_out_corridor_hw() { return gRoadSpatial.outCorridorHalfW; }

// ==================== STAGE 3: MESH BUFFER KERNEL C ABI ====================

ARSCITY_EXPORT(mesh_max_verts)
int32_t mesh_max_verts() { return arscity::geometry::MAX_MESH_VERTS; }

ARSCITY_EXPORT(mesh_positions_ptr)
float* mesh_positions_ptr() { return gMeshBuf.positions; }

ARSCITY_EXPORT(mesh_normals_ptr)
float* mesh_normals_ptr() { return gMeshBuf.normals; }

ARSCITY_EXPORT(mesh_colors_ptr)
float* mesh_colors_ptr() { return gMeshBuf.colors; }

ARSCITY_EXPORT(mesh_mat16_ptr)
float* mesh_mat16_ptr() { return gMeshBuf.mat16; }

ARSCITY_EXPORT(mesh_apply_contact_ao)
void mesh_apply_contact_ao(
    int32_t vertCount,
    float minY,
    float fadeH,
    float baseAO,
    int32_t hasTopBand,
    float topY,
    float topFadeH
) {
    gMeshBuf.applyContactAOVertexColors(vertCount, minY, fadeH, baseAO, hasTopBand, topY, topFadeH);
}

ARSCITY_EXPORT(mesh_transform_pos_norm)
void mesh_transform_pos_norm(int32_t vertCount, int32_t hasNormals) {
    gMeshBuf.transformPositionsAndNormals(vertCount, hasNormals);
}

ARSCITY_EXPORT(mesh_max_indices)
int32_t mesh_max_indices() { return arscity::geometry::MAX_MESH_INDICES; }

ARSCITY_EXPORT(mesh_indices_ptr)
uint32_t* mesh_indices_ptr() { return gMeshBuf.indices; }

ARSCITY_EXPORT(mesh_compute_vertex_normals)
void mesh_compute_vertex_normals(int32_t vertCount, int32_t indexCount) {
    gMeshBuf.computeTriangleVertexNormals(vertCount, indexCount);
}

} // extern "C"
