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
#include "core/buildings/BuildingGeometryKernel.hpp"
#include "core/buildings/FacadeTectonicKernel.hpp"
#include "core/roads/IntersectionGeometryKernel.hpp"
#include "core/transit/TransitGraphKernel.hpp"
#include "core/world/FloraGeometryKernel.hpp"
#include "core/simulation/AgentMeshKernel.hpp"
#include "core/buildings/InteriorGeometryKernel.hpp"
#include "core/buildings/FurnitureMeshKernel.hpp"
#include "core/buildings/TectonicComponentKernel.hpp"
#include "core/world/HydrologyMeshKernel.hpp"
#include "core/roads/StreetscapePropKernel.hpp"
#include "core/spatial/SpatialCullingBatchKernel.hpp"
#include "core/analysis/MicroclimateAcousticKernel.hpp"
#include "core/simulation/HydroRunoffStructuralKernel.hpp"
#include "core/buildings/PrefabArchetypeKernel.hpp"
#include "core/buildings/CustomCadGeometryKernel.hpp"
#include "core/world/PlacemakingPropKernel.hpp"
#include "core/zoning/DistrictSubdivisionKernel.hpp"
#include "core/roads/BridgeViaductMeshKernel.hpp"
#include "core/world/AtmosphereWeatherKernel.hpp"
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
#include "core/physics/CollisionKernel.hpp"
#include "core/render/VisibilityCullerKernel.hpp"
#include "core/simulation/ClimateGridKernel.hpp"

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
arscity::buildings::BuildingGeometryKernel gBuildingGeo;
arscity::buildings::FacadeTectonicKernel gFacade;
arscity::roads::IntersectionGeometryKernel gIntersection;
arscity::transit::TransitGraphKernel gTransit;
arscity::world::FloraGeometryKernel gFloraGeo;
arscity::simulation::AgentMeshKernel gAgentMesh;
arscity::buildings::InteriorGeometryKernel gInteriorGeo;
arscity::buildings::FurnitureMeshKernel gFurnGeo;
arscity::buildings::TectonicComponentKernel gTectGeo;
arscity::world::HydrologyMeshKernel gHydroMesh;
arscity::roads::StreetscapePropKernel gPropGeo;
arscity::spatial::SpatialCullingBatchKernel gCullBatch;
arscity::analysis::MicroclimateAcousticKernel gMicroEnv;
arscity::simulation::HydroRunoffStructuralKernel gRunoffStruct;
arscity::buildings::PrefabArchetypeKernel gPrefabArch;
arscity::buildings::CustomCadGeometryKernel gCadGeo;
arscity::world::PlacemakingPropKernel gPlaceProp;
arscity::zoning::DistrictSubdivisionKernel gDistrictSubdiv;
arscity::roads::BridgeViaductMeshKernel gBridgeMesh;
arscity::world::AtmosphereWeatherKernel gAtmoWx;
arscity::buildings::RoofEquipmentMeshKernel gRoofEq;
arscity::buildings::InteriorLayoutSolverKernel gIntLayout;
arscity::buildings::RoofSuperstructureKernel gRoofSuper;
arscity::audio::ProceduralAudioDspKernel gAudioDsp;
arscity::textures::ArchitecturalPbrAtlasKernel gPbrAtlas;
arscity::animation::SpringKinematicsKernel gSpringKin;
arscity::io::CityBinaryCodecKernel gCityBin;
arscity::zoning::LotEvaluationBatchKernel gLotEval;
arscity::spatial::RoadCurvatureSplineKernel gRoadSpline;
arscity::buildings::CatalogParametricKernel gCatParam;
arscity::spatial::SnapGizmoRayKernel gGizmoRay;
arscity::analysis::SolarVentilationScoreKernel gSolarVent;
arscity::world::ProceduralMapGeneratorKernel gMapGen;
arscity::world::SkyDomeLightingKernel gSkyLight;
arscity::analysis::CityEconomyAndInfraKernel gCityEcon;
arscity::world::LandscapeBiomeLayoutKernel gBiomeLayout;
arscity::buildings::CurtainWallGlazingKernel gCurtainWall;
arscity::world::WindAndFoliageSwayKernel gWindSway;
arscity::roads::IntersectionSignalPhaseKernel gSigPhase;
arscity::simulation::CrowdFlowFieldKernel gCrowdFlow;
arscity::analysis::PhotoOpticsCameraKernel gPhotoOpt;
arscity::buildings::BuildingThermalEnvelopeKernel gOttvEnv;
arscity::world::CoastalWaveHydroKernel gWaveHydro;
arscity::physics::CollisionKernel gCollision;
arscity::render::VisibilityCullerKernel gVisCuller;
arscity::simulation::ClimateGridKernel gClimateGrid;
} // namespace

extern "C" {

// ==================== CORE METADATA ====================

ARSCITY_EXPORT(arscity_core_version)
int32_t arscity_core_version() {
    return 560; // v8.0 (ABI 560: APILL 4-Phase Traffic Lights + 2.5s Yellow Clearance + Deterministic Stop-Line Yielding)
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

ARSCITY_EXPORT(traffic_set_node_elevation)
void traffic_set_node_elevation(int32_t nodeIdx, float elevationOffset, int32_t isRoundabout) {
    gTraffic.setNodeElevation(nodeIdx, elevationOffset, isRoundabout);
}

ARSCITY_EXPORT(traffic_set_edge_elevation)
void traffic_set_edge_elevation(int32_t edgeIdx, float startElevationOffset, float endElevationOffset) {
    gTraffic.setEdgeElevation(edgeIdx, startElevationOffset, endElevationOffset);
}

ARSCITY_EXPORT(traffic_rebuild_agents)
int32_t traffic_rebuild_agents(int32_t targetCount, int32_t useTerrain) {
    return gTraffic.rebuildAgents(targetCount, useTerrain ? &gTerrain : nullptr);
}

ARSCITY_EXPORT(traffic_step)
void traffic_step(float dt, int32_t useTerrain, int32_t buildBeams) {
    gTraffic.step(dt, useTerrain ? &gTerrain : nullptr, buildBeams != 0, &gFlood);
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

ARSCITY_EXPORT(traffic_set_signal_clock)
void traffic_set_signal_clock(float clockSec) { gTraffic.setSignalClock(clockSec); }

ARSCITY_EXPORT(traffic_set_signal_timing)
void traffic_set_signal_timing(float greenSec, float yellowSec) { gTraffic.setSignalTiming(greenSec, yellowSec); }

ARSCITY_EXPORT(traffic_set_node_signal_phase)
void traffic_set_node_signal_phase(int32_t nodeIdx, int32_t phase) { gTraffic.setNodeSignalOverride(nodeIdx, phase); }

ARSCITY_EXPORT(traffic_clear_signal_overrides)
void traffic_clear_signal_overrides() { gTraffic.clearSignalOverrides(); }

ARSCITY_EXPORT(traffic_yielding_signal_count)
int32_t traffic_yielding_signal_count() { return gTraffic.outYieldingSignalCount; }

ARSCITY_EXPORT(traffic_signal_yellow_sec)
float traffic_signal_yellow_sec() { return gTraffic.signalYellowSec; }

ARSCITY_EXPORT(traffic_signal_clock)
float traffic_signal_clock() { return gTraffic.signalClock; }

ARSCITY_EXPORT(traffic_node_signal_ptr)
uint8_t* traffic_node_signal_ptr() { return gTraffic.nodeSignalPhase; }

ARSCITY_EXPORT(traffic_remove_agent)
int32_t traffic_remove_agent(int32_t idx, int32_t buildBeams) {
    if (!gTraffic.removeAgent(idx)) return 0;
    gTraffic.writeOutputMatrices(buildBeams != 0);
    return 1;
}

ARSCITY_EXPORT(traffic_yaw_ptr)
float* traffic_yaw_ptr() { return gTraffic.agentYaw; }

ARSCITY_EXPORT(traffic_color_idx_ptr)
int32_t* traffic_color_idx_ptr() { return gTraffic.agentColorIndex; }

ARSCITY_EXPORT(traffic_id_ptr)
int32_t* traffic_id_ptr() { return gTraffic.agentId; }

ARSCITY_EXPORT(traffic_set_player_obstacle)
void traffic_set_player_obstacle(int32_t active, float x, float y, float z) {
    gTraffic.setPlayerObstacle(active, x, y, z);
}

ARSCITY_EXPORT(traffic_set_player_obstacle_ex)
void traffic_set_player_obstacle_ex(
    int32_t active,
    float x, float y, float z,
    float fwdX, float fwdZ,
    float speed,
    float halfLen, float halfWid
) {
    gTraffic.setPlayerObstacleEx(active, x, y, z, fwdX, fwdZ, speed, halfLen, halfWid);
}

ARSCITY_EXPORT(traffic_set_wetness)
void traffic_set_wetness(float wetness) {
    gTraffic.setWetness(wetness);
}

ARSCITY_EXPORT(traffic_clear_pedestrian_yields)
void traffic_clear_pedestrian_yields() {
    gTraffic.clearPedestrianYields();
}

ARSCITY_EXPORT(traffic_add_pedestrian_yield)
void traffic_add_pedestrian_yield(float x, float z) {
    gTraffic.addPedestrianYield(x, z);
}

ARSCITY_EXPORT(traffic_transforms_ptr)
float* traffic_transforms_ptr() {
    return gTraffic.agentTransforms;
}

ARSCITY_EXPORT(traffic_transform_stride)
int32_t traffic_transform_stride() {
    return arscity::simulation::TRAFFIC_TRANSFORM_STRIDE;
}

ARSCITY_EXPORT(traffic_lean_ptr)
float* traffic_lean_ptr() {
    return gTraffic.agentLeanAngle;
}

ARSCITY_EXPORT(traffic_flags_ptr)
uint8_t* traffic_flags_ptr() {
    return gTraffic.agentFlags;
}

ARSCITY_EXPORT(traffic_edge_idx_ptr)
int32_t* traffic_edge_idx_ptr() {
    return gTraffic.agentEdgeIdx;
}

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
    gPedestrian.step(dt, useTerrain ? &gTerrain : nullptr, umbrellasActive != 0, &gTraffic);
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

ARSCITY_EXPORT(pedestrian_zone_kind_ptr)
uint8_t* pedestrian_zone_kind_ptr() { return gPedestrian.agentZoneKind; }

ARSCITY_EXPORT(pedestrian_yaw_ptr)
float* pedestrian_yaw_ptr() { return gPedestrian.agentYaw; }

ARSCITY_EXPORT(pedestrian_waiting_signal_ptr)
uint8_t* pedestrian_waiting_signal_ptr() { return gPedestrian.agentWaitingSignal; }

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

// ==================== PHASE 1: BUILDING & FACADE GEOMETRY KERNELS C ABI ====================

ARSCITY_EXPORT(bld_positions_ptr)
float* bld_positions_ptr() { return gBuildingGeo.positions; }

ARSCITY_EXPORT(bld_normals_ptr)
float* bld_normals_ptr() { return gBuildingGeo.normals; }

ARSCITY_EXPORT(bld_uvs_ptr)
float* bld_uvs_ptr() { return gBuildingGeo.uvs; }

ARSCITY_EXPORT(bld_colors_ptr)
float* bld_colors_ptr() { return gBuildingGeo.colors; }

ARSCITY_EXPORT(bld_indices_ptr)
uint32_t* bld_indices_ptr() { return gBuildingGeo.indices; }

ARSCITY_EXPORT(bld_vert_count)
int32_t bld_vert_count() { return gBuildingGeo.outVertCount; }

ARSCITY_EXPORT(bld_index_count)
int32_t bld_index_count() { return gBuildingGeo.outIndexCount; }

ARSCITY_EXPORT(bld_range_start)
int32_t bld_range_start(int32_t r) { return (r >= 0 && r < 4) ? gBuildingGeo.rangeStart[r] : 0; }

ARSCITY_EXPORT(bld_range_count)
int32_t bld_range_count(int32_t r) { return (r >= 0 && r < 4) ? gBuildingGeo.rangeCount[r] : 0; }

ARSCITY_EXPORT(bld_reset_openings)
void bld_reset_openings() { gBuildingGeo.resetWallOpenings(); }

ARSCITY_EXPORT(bld_add_opening)
int32_t bld_add_opening(float posRatio, float width, float sillH, float height, int32_t isWindow) {
    return gBuildingGeo.addWallOpening(posRatio, width, sillH, height, isWindow);
}

ARSCITY_EXPORT(bld_reset_box_batch)
void bld_reset_box_batch() { gBuildingGeo.resetBoxBatch(); }

ARSCITY_EXPORT(bld_add_box_batch)
int32_t bld_add_box_batch(
    float w, float h, float d,
    float cx, float cy, float cz,
    float rx, float ry, float rz,
    float uvScale, int32_t rangeIdx,
    int32_t applyAO, float aoMinY, float aoFadeH, float aoDarkening
) {
    return gBuildingGeo.addBoxBatchItem(w, h, d, cx, cy, cz, rx, ry, rz, uvScale, rangeIdx, applyAO, aoMinY, aoFadeH, aoDarkening);
}

ARSCITY_EXPORT(bld_build_box_batch)
int32_t bld_build_box_batch(int32_t count) {
    return gBuildingGeo.buildBoxBatch(count);
}

ARSCITY_EXPORT(bld_build_subquad_wall)
int32_t bld_build_subquad_wall(float length, float baseY, float height, float thickness, int32_t openingCount) {
    return gBuildingGeo.buildSubQuadWall(length, baseY, height, thickness, openingCount);
}

ARSCITY_EXPORT(bld_build_frustum_tier)
int32_t bld_build_frustum_tier(float bw, float bl, float tw, float tl, float y0, float h, int32_t includeUnderside, float aoDarkening) {
    return gBuildingGeo.buildRoofFrustumTier(bw, bl, tw, tl, y0, h, includeUnderside, aoDarkening);
}

ARSCITY_EXPORT(bld_build_roof_typology)
int32_t bld_build_roof_typology(int32_t roofTypeCode, float rw, float rl, float baseY, float roofH, int32_t teethCount, float aoDarkening) {
    return gBuildingGeo.buildRoofTypology(roofTypeCode, rw, rl, baseY, roofH, teethCount, aoDarkening);
}

ARSCITY_EXPORT(facade_positions_ptr)
float* facade_positions_ptr() { return gFacade.positions; }

ARSCITY_EXPORT(facade_normals_ptr)
float* facade_normals_ptr() { return gFacade.normals; }

ARSCITY_EXPORT(facade_uvs_ptr)
float* facade_uvs_ptr() { return gFacade.uvs; }

ARSCITY_EXPORT(facade_colors_ptr)
float* facade_colors_ptr() { return gFacade.colors; }

ARSCITY_EXPORT(facade_indices_ptr)
uint32_t* facade_indices_ptr() { return gFacade.indices; }

ARSCITY_EXPORT(facade_poly_x_ptr)
float* facade_poly_x_ptr() { return gFacade.polyX; }

ARSCITY_EXPORT(facade_poly_z_ptr)
float* facade_poly_z_ptr() { return gFacade.polyZ; }

ARSCITY_EXPORT(facade_vert_count)
int32_t facade_vert_count() { return gFacade.outVertCount; }

ARSCITY_EXPORT(facade_index_count)
int32_t facade_index_count() { return gFacade.outIndexCount; }

ARSCITY_EXPORT(facade_range_start)
int32_t facade_range_start(int32_t r) { return (r >= 0 && r < 4) ? gFacade.rangeStart[r] : 0; }

ARSCITY_EXPORT(facade_range_count)
int32_t facade_range_count(int32_t r) { return (r >= 0 && r < 4) ? gFacade.rangeCount[r] : 0; }

ARSCITY_EXPORT(facade_extrude_polygon)
int32_t facade_extrude_polygon(int32_t vertCount, float baseY, float height, float uvScale, int32_t applyContactAO, float aoDarkening) {
    return gFacade.extrudeFootprintPolygon(vertCount, baseY, height, uvScale, applyContactAO, aoDarkening);
}

ARSCITY_EXPORT(facade_build_fenestration)
int32_t facade_build_fenestration(
    float wallW, float baseY, int32_t floorCount, float floorH,
    float winW, float winH, float sillH, float baySpacing,
    float wallHalfDepth, float recessDepth
) {
    return gFacade.buildFenestrationGrid(wallW, baseY, floorCount, floorH, winW, winH, sillH, baySpacing, wallHalfDepth, recessDepth);
}

ARSCITY_EXPORT(facade_build_louvers)
int32_t facade_build_louvers(float wallW, float baseY, float totalH, float spacing, float bladeW, float bladeD, float offsetZ) {
    return gFacade.buildSecondarySkinLouvers(wallW, baseY, totalH, spacing, bladeW, bladeD, offsetZ);
}

ARSCITY_EXPORT(facade_build_balcony)
int32_t facade_build_balcony(float width, float depth, float baseY, float railH, float postSpacing) {
    return gFacade.buildBalconyAndRailing(width, depth, baseY, railH, postSpacing);
}

ARSCITY_EXPORT(facade_build_column_grid)
int32_t facade_build_column_grid(float width, float length, float baseY, float height, float colSize, int32_t nx, int32_t nz) {
    return gFacade.buildColumnGrid(width, length, baseY, height, colSize, nx, nz);
}

// ==================== PHASE 2: INTERSECTION & TRANSIT KERNELS C ABI ====================

ARSCITY_EXPORT(junc_positions_ptr)
float* junc_positions_ptr() { return gIntersection.positions; }

ARSCITY_EXPORT(junc_normals_ptr)
float* junc_normals_ptr() { return gIntersection.normals; }

ARSCITY_EXPORT(junc_uvs_ptr)
float* junc_uvs_ptr() { return gIntersection.uvs; }

ARSCITY_EXPORT(junc_indices_ptr)
uint32_t* junc_indices_ptr() { return gIntersection.indices; }

ARSCITY_EXPORT(junc_vert_count)
int32_t junc_vert_count() { return gIntersection.outVertCount; }

ARSCITY_EXPORT(junc_index_count)
int32_t junc_index_count() { return gIntersection.outIndexCount; }

ARSCITY_EXPORT(junc_range_start)
int32_t junc_range_start(int32_t r) { return (r >= 0 && r < 4) ? gIntersection.rangeStart[r] : 0; }

ARSCITY_EXPORT(junc_range_count)
int32_t junc_range_count(int32_t r) { return (r >= 0 && r < 4) ? gIntersection.rangeCount[r] : 0; }

ARSCITY_EXPORT(junc_reset_arms)
void junc_reset_arms() { gIntersection.resetArms(); }

ARSCITY_EXPORT(junc_add_arm)
int32_t junc_add_arm(float dirX, float dirZ, float width, float angle) {
    return gIntersection.addArm(dirX, dirZ, width, angle);
}

ARSCITY_EXPORT(junc_build_deck)
int32_t junc_build_deck(float cx, float cz, float asphaltY) {
    return gIntersection.buildJunctionDeck(cx, cz, asphaltY);
}

ARSCITY_EXPORT(junc_set_deck_y)
void junc_set_deck_y(float asphaltY) {
    gIntersection.applyUniformDeckHeight(asphaltY);
}

ARSCITY_EXPORT(junc_build_culdesac)
int32_t junc_build_culdesac(
    float cx, float cz, float asphaltY,
    float roadDirX, float roadDirZ,
    float roadWidth, float asphaltRadius, float outerRadius,
    float sidewalkStep, int32_t arcSegs, int32_t useTerrain
) {
    return gIntersection.buildCulDeSacGeometry(
        cx, cz, asphaltY, roadDirX, roadDirZ,
        roadWidth, asphaltRadius, outerRadius, sidewalkStep, arcSegs,
        useTerrain ? &gTerrain : nullptr
    );
}

ARSCITY_EXPORT(junc_build_crosswalks)
int32_t junc_build_crosswalks(float cx, float cz, float stripeY, float radiusOffset, float stripeWidth, float stripeLen) {
    return gIntersection.buildCrosswalkStripes(cx, cz, stripeY, radiusOffset, stripeWidth, stripeLen);
}

ARSCITY_EXPORT(transit_reset)
void transit_reset() { gTransit.reset(); }

ARSCITY_EXPORT(transit_add_node)
int32_t transit_add_node(float x, float y, float z) { return gTransit.addNode(x, y, z); }

ARSCITY_EXPORT(transit_add_edge)
int32_t transit_add_edge(int32_t nodeA, int32_t nodeB, float lengthM, int32_t isPedestrian) {
    return gTransit.addEdge(nodeA, nodeB, lengthM, isPedestrian);
}

ARSCITY_EXPORT(transit_add_building)
int32_t transit_add_building(float x, float z, int32_t isResidential) {
    return gTransit.addBuilding(x, z, isResidential);
}

ARSCITY_EXPORT(transit_find_astar)
int32_t transit_find_astar(int32_t startIdx, int32_t goalIdx, int32_t excludePedestrian) {
    return gTransit.findShortestPathAStar(startIdx, goalIdx, excludePedestrian);
}

ARSCITY_EXPORT(transit_out_path_ptr)
int32_t* transit_out_path_ptr() { return gTransit.outPathNodes; }

ARSCITY_EXPORT(transit_out_path_len)
int32_t transit_out_path_len() { return gTransit.outPathLen; }

ARSCITY_EXPORT(transit_out_path_length_m)
float transit_out_path_length_m() { return gTransit.outPathLengthM; }

ARSCITY_EXPORT(transit_source_nodes_ptr)
int32_t* transit_source_nodes_ptr() { return gTransit.sourceNodes; }

ARSCITY_EXPORT(transit_compute_multi_dijkstra)
int32_t transit_compute_multi_dijkstra(int32_t sourceCount, int32_t excludePedestrian) {
    return gTransit.computeMultiSourceDijkstra(sourceCount, excludePedestrian);
}

ARSCITY_EXPORT(transit_out_node_dist_ptr)
float* transit_out_node_dist_ptr() { return gTransit.outNodeDistM; }

ARSCITY_EXPORT(transit_build_brt_and_walkability)
int32_t transit_build_brt_and_walkability(int32_t useTerrain, int32_t maxStops, float coverageRadiusM) {
    return gTransit.buildBrtCorridorAndWalkability(useTerrain ? &gTerrain : nullptr, maxStops, coverageRadiusM);
}

ARSCITY_EXPORT(transit_stop_x_ptr)
float* transit_stop_x_ptr() { return gTransit.stopX; }

ARSCITY_EXPORT(transit_stop_y_ptr)
float* transit_stop_y_ptr() { return gTransit.stopY; }

ARSCITY_EXPORT(transit_stop_z_ptr)
float* transit_stop_z_ptr() { return gTransit.stopZ; }

ARSCITY_EXPORT(transit_stop_yaw_ptr)
float* transit_stop_yaw_ptr() { return gTransit.stopYaw; }

ARSCITY_EXPORT(transit_out_bld_covered_ptr)
uint8_t* transit_out_bld_covered_ptr() { return gTransit.outBldCovered; }

ARSCITY_EXPORT(transit_out_stop_count)
int32_t transit_out_stop_count() { return gTransit.outStopCount; }

ARSCITY_EXPORT(transit_out_route_length_m)
float transit_out_route_length_m() { return gTransit.outRouteLengthM; }

ARSCITY_EXPORT(transit_out_coverage_pct)
int32_t transit_out_coverage_pct() { return gTransit.outTransitCoveragePct; }

ARSCITY_EXPORT(transit_out_walkability_score)
int32_t transit_out_walkability_score() { return gTransit.outWalkabilityScore; }

ARSCITY_EXPORT(transit_out_avg_distance_m)
int32_t transit_out_avg_distance_m() { return gTransit.outAvgDistanceM; }

// ==================== FLORA GEOMETRY KERNEL (PHASE 3 C++ 15% EXPANSION) ====================

ARSCITY_EXPORT(flora_geo_build_coconut_palm)
int32_t flora_geo_build_coconut_palm(float scaleRadius) {
    return gFloraGeo.buildCoconutPalm(scaleRadius);
}

ARSCITY_EXPORT(flora_geo_build_highland_pine)
int32_t flora_geo_build_highland_pine(float scaleRadius, int32_t extendSlopeRoot) {
    return gFloraGeo.buildHighlandPine(scaleRadius, extendSlopeRoot);
}

ARSCITY_EXPORT(flora_geo_build_tropical_shade)
int32_t flora_geo_build_tropical_shade(float scaleRadius, float totalHeight, int32_t variantId) {
    return gFloraGeo.buildTropicalShadeTree(scaleRadius, totalHeight, variantId);
}

ARSCITY_EXPORT(flora_geo_positions_ptr)
float* flora_geo_positions_ptr() { return gFloraGeo.positions; }

ARSCITY_EXPORT(flora_geo_normals_ptr)
float* flora_geo_normals_ptr() { return gFloraGeo.normals; }

ARSCITY_EXPORT(flora_geo_uvs_ptr)
float* flora_geo_uvs_ptr() { return gFloraGeo.uvs; }

ARSCITY_EXPORT(flora_geo_colors_ptr)
float* flora_geo_colors_ptr() { return gFloraGeo.colors; }

ARSCITY_EXPORT(flora_geo_tint_ptr)
float* flora_geo_tint_ptr() { return gFloraGeo.tintMask; }

ARSCITY_EXPORT(flora_geo_indices_ptr)
uint32_t* flora_geo_indices_ptr() { return gFloraGeo.indices; }

ARSCITY_EXPORT(flora_geo_vert_count)
int32_t flora_geo_vert_count() { return gFloraGeo.outVertCount; }

ARSCITY_EXPORT(flora_geo_index_count)
int32_t flora_geo_index_count() { return gFloraGeo.outIndexCount; }

ARSCITY_EXPORT(flora_geo_range_start)
int32_t flora_geo_range_start(int32_t r) {
    return (r >= 0 && r < arscity::world::FLORA_SUB_RANGES) ? gFloraGeo.rangeStart[r] : 0;
}

ARSCITY_EXPORT(flora_geo_range_count)
int32_t flora_geo_range_count(int32_t r) {
    return (r >= 0 && r < arscity::world::FLORA_SUB_RANGES) ? gFloraGeo.rangeCount[r] : 0;
}

// ==================== AGENT MESH KERNEL (PHASE 3 C++ 15% EXPANSION) ====================

ARSCITY_EXPORT(agent_mesh_build_vehicle_part)
int32_t agent_mesh_build_vehicle_part(int32_t archetypeId, int32_t partId) {
    return gAgentMesh.buildVehiclePart(archetypeId, partId);
}

ARSCITY_EXPORT(agent_mesh_build_pedestrian_part)
int32_t agent_mesh_build_pedestrian_part(int32_t partId) {
    return gAgentMesh.buildPedestrianPart(partId);
}

ARSCITY_EXPORT(agent_mesh_positions_ptr)
float* agent_mesh_positions_ptr() { return gAgentMesh.positions; }

ARSCITY_EXPORT(agent_mesh_normals_ptr)
float* agent_mesh_normals_ptr() { return gAgentMesh.normals; }

ARSCITY_EXPORT(agent_mesh_uvs_ptr)
float* agent_mesh_uvs_ptr() { return gAgentMesh.uvs; }

ARSCITY_EXPORT(agent_mesh_colors_ptr)
float* agent_mesh_colors_ptr() { return gAgentMesh.colors; }

ARSCITY_EXPORT(agent_mesh_tint_ptr)
float* agent_mesh_tint_ptr() { return gAgentMesh.tintMask; }

ARSCITY_EXPORT(agent_mesh_indices_ptr)
uint32_t* agent_mesh_indices_ptr() { return gAgentMesh.indices; }

ARSCITY_EXPORT(agent_mesh_vert_count)
int32_t agent_mesh_vert_count() { return gAgentMesh.outVertCount; }

ARSCITY_EXPORT(agent_mesh_index_count)
int32_t agent_mesh_index_count() { return gAgentMesh.outIndexCount; }

// ==================== WAVE 2 PHASE A: INTERIOR, FURNITURE & TECTONIC KERNELS ====================

ARSCITY_EXPORT(int_geo_build_room_shell)
int32_t int_geo_build_room_shell(
    float width, float depth, float floorY, float height,
    float wallInset, float slabThick, int32_t includeCoveCeiling
) {
    return gInteriorGeo.buildRoomShell(width, depth, floorY, height, wallInset, slabThick, includeCoveCeiling);
}

ARSCITY_EXPORT(int_geo_build_partition_wall)
int32_t int_geo_build_partition_wall(
    float length, float baseY, float height, float thickness,
    float doorCenterRatio, float doorW, float doorH
) {
    return gInteriorGeo.buildPartitionWallWithPortal(length, baseY, height, thickness, doorCenterRatio, doorW, doorH);
}

ARSCITY_EXPORT(int_geo_build_staircase)
int32_t int_geo_build_staircase(
    float flightW, float runLen, float riseH, float baseY,
    int32_t stepCount, int32_t isLShaped
) {
    return gInteriorGeo.buildStaircaseFlight(flightW, runLen, riseH, baseY, stepCount, isLShaped);
}

ARSCITY_EXPORT(int_geo_build_slat_divider)
int32_t int_geo_build_slat_divider(
    float width, float height, float baseY,
    int32_t slatCount, float slatW, float slatD
) {
    return gInteriorGeo.buildJapandiSlatDivider(width, height, baseY, slatCount, slatW, slatD);
}

ARSCITY_EXPORT(int_geo_positions_ptr) float* int_geo_positions_ptr() { return gInteriorGeo.positions; }
ARSCITY_EXPORT(int_geo_normals_ptr) float* int_geo_normals_ptr() { return gInteriorGeo.normals; }
ARSCITY_EXPORT(int_geo_uvs_ptr) float* int_geo_uvs_ptr() { return gInteriorGeo.uvs; }
ARSCITY_EXPORT(int_geo_colors_ptr) float* int_geo_colors_ptr() { return gInteriorGeo.colors; }
ARSCITY_EXPORT(int_geo_indices_ptr) uint32_t* int_geo_indices_ptr() { return gInteriorGeo.indices; }
ARSCITY_EXPORT(int_geo_vert_count) int32_t int_geo_vert_count() { return gInteriorGeo.outVertCount; }
ARSCITY_EXPORT(int_geo_index_count) int32_t int_geo_index_count() { return gInteriorGeo.outIndexCount; }
ARSCITY_EXPORT(int_geo_range_start) int32_t int_geo_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::INT_SUB_RANGES) ? gInteriorGeo.rangeStart[r] : 0;
}
ARSCITY_EXPORT(int_geo_range_count) int32_t int_geo_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::INT_SUB_RANGES) ? gInteriorGeo.rangeCount[r] : 0;
}

ARSCITY_EXPORT(furn_geo_build_archetype)
int32_t furn_geo_build_archetype(int32_t archetypeId, float w, float d, float h) {
    return gFurnGeo.buildFurnitureArchetype(archetypeId, w, d, h);
}

ARSCITY_EXPORT(furn_geo_positions_ptr) float* furn_geo_positions_ptr() { return gFurnGeo.positions; }
ARSCITY_EXPORT(furn_geo_normals_ptr) float* furn_geo_normals_ptr() { return gFurnGeo.normals; }
ARSCITY_EXPORT(furn_geo_uvs_ptr) float* furn_geo_uvs_ptr() { return gFurnGeo.uvs; }
ARSCITY_EXPORT(furn_geo_colors_ptr) float* furn_geo_colors_ptr() { return gFurnGeo.colors; }
ARSCITY_EXPORT(furn_geo_indices_ptr) uint32_t* furn_geo_indices_ptr() { return gFurnGeo.indices; }
ARSCITY_EXPORT(furn_geo_vert_count) int32_t furn_geo_vert_count() { return gFurnGeo.outVertCount; }
ARSCITY_EXPORT(furn_geo_index_count) int32_t furn_geo_index_count() { return gFurnGeo.outIndexCount; }
ARSCITY_EXPORT(furn_geo_range_start) int32_t furn_geo_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::FURN_SUB_RANGES) ? gFurnGeo.rangeStart[r] : 0;
}
ARSCITY_EXPORT(furn_geo_range_count) int32_t furn_geo_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::FURN_SUB_RANGES) ? gFurnGeo.rangeCount[r] : 0;
}

ARSCITY_EXPORT(tect_geo_build_roster)
int32_t tect_geo_build_roster(float width, float height, float depth, int32_t cols, int32_t rows, int32_t patternType) {
    return gTectGeo.buildBreezeBlockRoster(width, height, depth, cols, rows, patternType);
}

ARSCITY_EXPORT(tect_geo_build_brise_soleil)
int32_t tect_geo_build_brise_soleil(float width, float projDepth, float baseY, int32_t bladeCount, float bladeAngleRad) {
    return gTectGeo.buildBriseSoleilCanopy(width, projDepth, baseY, bladeCount, bladeAngleRad);
}

ARSCITY_EXPORT(tect_geo_build_plinth_steps)
int32_t tect_geo_build_plinth_steps(float width, float depth, float plinthH, float stepWidth, int32_t stepCount) {
    return gTectGeo.buildFoundationPlinthWithSteps(width, depth, plinthH, stepWidth, stepCount);
}

ARSCITY_EXPORT(tect_geo_build_walkway)
int32_t tect_geo_build_walkway(float width, float length, float slabH, float paverPitch) {
    return gTectGeo.buildEntranceWalkway(width, length, slabH, paverPitch);
}

ARSCITY_EXPORT(tect_geo_build_truss_mustaka)
int32_t tect_geo_build_truss_mustaka(float spanW, float roofH, float baseY, int32_t trussCount) {
    return gTectGeo.buildRoofTrussAndMustaka(spanW, roofH, baseY, trussCount);
}

ARSCITY_EXPORT(tect_geo_positions_ptr) float* tect_geo_positions_ptr() { return gTectGeo.positions; }
ARSCITY_EXPORT(tect_geo_normals_ptr) float* tect_geo_normals_ptr() { return gTectGeo.normals; }
ARSCITY_EXPORT(tect_geo_uvs_ptr) float* tect_geo_uvs_ptr() { return gTectGeo.uvs; }
ARSCITY_EXPORT(tect_geo_colors_ptr) float* tect_geo_colors_ptr() { return gTectGeo.colors; }
ARSCITY_EXPORT(tect_geo_indices_ptr) uint32_t* tect_geo_indices_ptr() { return gTectGeo.indices; }
ARSCITY_EXPORT(tect_geo_vert_count) int32_t tect_geo_vert_count() { return gTectGeo.outVertCount; }
ARSCITY_EXPORT(tect_geo_index_count) int32_t tect_geo_index_count() { return gTectGeo.outIndexCount; }
ARSCITY_EXPORT(tect_geo_range_start) int32_t tect_geo_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::TECT_SUB_RANGES) ? gTectGeo.rangeStart[r] : 0;
}
ARSCITY_EXPORT(tect_geo_range_count) int32_t tect_geo_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::TECT_SUB_RANGES) ? gTectGeo.rangeCount[r] : 0;
}

// ==================== WAVE 2 PHASE B: HYDROLOGY, STREETSCAPE PROP & SPATIAL CULLING KERNELS ====================

ARSCITY_EXPORT(hydro_mesh_reset_ctrl) void hydro_mesh_reset_ctrl() { gHydroMesh.resetControlPoints(); }
ARSCITY_EXPORT(hydro_mesh_add_ctrl) int32_t hydro_mesh_add_ctrl(float x, float y, float z, float width) {
    return gHydroMesh.addControlPoint(x, y, z, width);
}
ARSCITY_EXPORT(hydro_mesh_build_river) int32_t hydro_mesh_build_river(int32_t segs, float waterOffsetY, float bankDepth, int32_t useTerrain) {
    return gHydroMesh.buildRiverRibbon(segs, waterOffsetY, bankDepth, useTerrain ? &gTerrain : nullptr);
}
ARSCITY_EXPORT(hydro_mesh_build_lake_disc) int32_t hydro_mesh_build_lake_disc(
    float radiusX, float radiusZ, float thickness, int32_t radialSegs, int32_t ringSegs
) {
    return gHydroMesh.buildLakeWaterDisc(radiusX, radiusZ, thickness, radialSegs, ringSegs);
}
ARSCITY_EXPORT(hydro_mesh_positions_ptr) float* hydro_mesh_positions_ptr() { return gHydroMesh.positions; }
ARSCITY_EXPORT(hydro_mesh_normals_ptr) float* hydro_mesh_normals_ptr() { return gHydroMesh.normals; }
ARSCITY_EXPORT(hydro_mesh_uvs_ptr) float* hydro_mesh_uvs_ptr() { return gHydroMesh.uvs; }
ARSCITY_EXPORT(hydro_mesh_colors_ptr) float* hydro_mesh_colors_ptr() { return gHydroMesh.colors; }
ARSCITY_EXPORT(hydro_mesh_indices_ptr) uint32_t* hydro_mesh_indices_ptr() { return gHydroMesh.indices; }
ARSCITY_EXPORT(hydro_mesh_vert_count) int32_t hydro_mesh_vert_count() { return gHydroMesh.outVertCount; }
ARSCITY_EXPORT(hydro_mesh_index_count) int32_t hydro_mesh_index_count() { return gHydroMesh.outIndexCount; }
ARSCITY_EXPORT(hydro_mesh_range_start) int32_t hydro_mesh_range_start(int32_t r) {
    return (r >= 0 && r < arscity::world::HYDRO_SUB_RANGES) ? gHydroMesh.rangeStart[r] : 0;
}
ARSCITY_EXPORT(hydro_mesh_range_count) int32_t hydro_mesh_range_count(int32_t r) {
    return (r >= 0 && r < arscity::world::HYDRO_SUB_RANGES) ? gHydroMesh.rangeCount[r] : 0;
}

ARSCITY_EXPORT(prop_geo_build) int32_t prop_geo_build(int32_t propType) { return gPropGeo.buildPropGeometry(propType); }
ARSCITY_EXPORT(prop_geo_positions_ptr) float* prop_geo_positions_ptr() { return gPropGeo.positions; }
ARSCITY_EXPORT(prop_geo_normals_ptr) float* prop_geo_normals_ptr() { return gPropGeo.normals; }
ARSCITY_EXPORT(prop_geo_uvs_ptr) float* prop_geo_uvs_ptr() { return gPropGeo.uvs; }
ARSCITY_EXPORT(prop_geo_indices_ptr) uint32_t* prop_geo_indices_ptr() { return gPropGeo.indices; }
ARSCITY_EXPORT(prop_geo_vert_count) int32_t prop_geo_vert_count() { return gPropGeo.outVertCount; }
ARSCITY_EXPORT(prop_geo_index_count) int32_t prop_geo_index_count() { return gPropGeo.outIndexCount; }
ARSCITY_EXPORT(prop_geo_range_start) int32_t prop_geo_range_start(int32_t r) {
    return (r >= 0 && r < arscity::roads::PROP_SUB_RANGES) ? gPropGeo.rangeStart[r] : 0;
}
ARSCITY_EXPORT(prop_geo_range_count) int32_t prop_geo_range_count(int32_t r) {
    return (r >= 0 && r < arscity::roads::PROP_SUB_RANGES) ? gPropGeo.rangeCount[r] : 0;
}
ARSCITY_EXPORT(prop_sample_x_ptr) float* prop_sample_x_ptr() { return gPropGeo.sampleX; }
ARSCITY_EXPORT(prop_sample_y_ptr) float* prop_sample_y_ptr() { return gPropGeo.sampleY; }
ARSCITY_EXPORT(prop_sample_z_ptr) float* prop_sample_z_ptr() { return gPropGeo.sampleZ; }
ARSCITY_EXPORT(prop_sample_nx_ptr) float* prop_sample_nx_ptr() { return gPropGeo.sampleNormX; }
ARSCITY_EXPORT(prop_sample_nz_ptr) float* prop_sample_nz_ptr() { return gPropGeo.sampleNormZ; }
ARSCITY_EXPORT(prop_sample_dist_ptr) float* prop_sample_dist_ptr() { return gPropGeo.sampleDist; }
ARSCITY_EXPORT(prop_sample_bridge_ptr) uint8_t* prop_sample_bridge_ptr() { return gPropGeo.sampleIsBridge; }
ARSCITY_EXPORT(prop_solve_placements) int32_t prop_solve_placements(
    int32_t sampleCount, float lateralOffset, float spacingM,
    float startClearance, float endClearance, float sidewalkStep, int32_t bilateral
) {
    return gPropGeo.solveCorridorPlacements(sampleCount, lateralOffset, spacingM, startClearance, endClearance, sidewalkStep, bilateral);
}
ARSCITY_EXPORT(prop_out_x_ptr) float* prop_out_x_ptr() { return gPropGeo.outPlaceX; }
ARSCITY_EXPORT(prop_out_y_ptr) float* prop_out_y_ptr() { return gPropGeo.outPlaceY; }
ARSCITY_EXPORT(prop_out_z_ptr) float* prop_out_z_ptr() { return gPropGeo.outPlaceZ; }
ARSCITY_EXPORT(prop_out_yaw_ptr) float* prop_out_yaw_ptr() { return gPropGeo.outPlaceYaw; }
ARSCITY_EXPORT(prop_out_side_ptr) int8_t* prop_out_side_ptr() { return gPropGeo.outPlaceSide; }

ARSCITY_EXPORT(cull_batch_pos_x_ptr) float* cull_batch_pos_x_ptr() { return gCullBatch.posX; }
ARSCITY_EXPORT(cull_batch_pos_y_ptr) float* cull_batch_pos_y_ptr() { return gCullBatch.posY; }
ARSCITY_EXPORT(cull_batch_pos_z_ptr) float* cull_batch_pos_z_ptr() { return gCullBatch.posZ; }
ARSCITY_EXPORT(cull_batch_yaw_ptr) float* cull_batch_yaw_ptr() { return gCullBatch.yaw; }
ARSCITY_EXPORT(cull_batch_scale_ptr) float* cull_batch_scale_ptr() { return gCullBatch.scaleXYZ; }
ARSCITY_EXPORT(cull_batch_radii_ptr) float* cull_batch_radii_ptr() { return gCullBatch.radii; }
ARSCITY_EXPORT(cull_batch_view_proj_ptr) float* cull_batch_view_proj_ptr() { return gCullBatch.viewProjMatrix; }
ARSCITY_EXPORT(cull_batch_extract_frustum) void cull_batch_extract_frustum() { gCullBatch.extractFrustumPlanes(); }
ARSCITY_EXPORT(cull_batch_compose_trs) int32_t cull_batch_compose_trs(
    int32_t count, float camX, float camY, float camZ, float maxDist, float nearBypassDist, float defaultRadius
) {
    return gCullBatch.composeTRSAndCullBatch(count, camX, camY, camZ, maxDist, nearBypassDist, defaultRadius);
}
ARSCITY_EXPORT(cull_batch_classify_buildings) int32_t cull_batch_classify_buildings(
    int32_t count, float camX, float camZ, float interiorCutoffM, float nearBypassM, int32_t xRayActive, int32_t activeIndoorIdx
) {
    return gCullBatch.classifyHybridBuildingVisibility(count, camX, camZ, interiorCutoffM, nearBypassM, xRayActive, activeIndoorIdx);
}
ARSCITY_EXPORT(cull_batch_out_matrices_ptr) float* cull_batch_out_matrices_ptr() { return gCullBatch.outMatrices; }
ARSCITY_EXPORT(cull_batch_out_vis_indices_ptr) int32_t* cull_batch_out_vis_indices_ptr() { return gCullBatch.outVisibleIndices; }
ARSCITY_EXPORT(cull_batch_out_vis_mask_ptr) uint8_t* cull_batch_out_vis_mask_ptr() { return gCullBatch.outVisibleMask; }
ARSCITY_EXPORT(cull_batch_out_int_mask_ptr) uint8_t* cull_batch_out_int_mask_ptr() { return gCullBatch.outInteriorMask; }
ARSCITY_EXPORT(cull_batch_out_frustum_mask_ptr) uint8_t* cull_batch_out_frustum_mask_ptr() { return gCullBatch.outFrustumCulledMask; }
ARSCITY_EXPORT(cull_batch_out_lod_ptr) uint8_t* cull_batch_out_lod_ptr() { return gCullBatch.outLodTier; }

// ==================== WAVE 2 PHASE C: MICROCLIMATE, ACOUSTICS, SOLAR, RUNOFF & STRUCTURAL ====================

ARSCITY_EXPORT(micro_env_reset) void micro_env_reset() { gMicroEnv.resetAll(); }
ARSCITY_EXPORT(micro_env_add_building) int32_t micro_env_add_building(
    float x, float z, float halfW, float halfD, float height,
    int32_t floors, float activityNoiseDba, float gsbM, int32_t isHeavyGlass
) {
    return gMicroEnv.addBuilding(x, z, halfW, halfD, height, floors, activityNoiseDba, gsbM, isHeavyGlass);
}
ARSCITY_EXPORT(micro_env_add_tree) int32_t micro_env_add_tree(float x, float z, int32_t isDenseBuffer) {
    return gMicroEnv.addTree(x, z, isDenseBuffer);
}
ARSCITY_EXPORT(micro_env_add_river_pt) int32_t micro_env_add_river_pt(float x, float z) {
    return gMicroEnv.addRiverPoint(x, z);
}
ARSCITY_EXPORT(micro_env_add_road_seg) int32_t micro_env_add_road_seg(float midX, float midZ, float width, float baseDba) {
    return gMicroEnv.addRoadSegment(midX, midZ, width, baseDba);
}
ARSCITY_EXPORT(micro_env_query_x_ptr) float* micro_env_query_x_ptr() { return gMicroEnv.queryX; }
ARSCITY_EXPORT(micro_env_query_z_ptr) float* micro_env_query_z_ptr() { return gMicroEnv.queryZ; }
ARSCITY_EXPORT(micro_env_eval_thermal) int32_t micro_env_eval_thermal(
    int32_t queryCount, float baselineTempC, float tempPerFloor,
    float coolPerTree, float coolPerRiver, float bldRad, float treeRad, float riverRad
) {
    return gMicroEnv.evaluateThermalPoints(queryCount, baselineTempC, tempPerFloor, coolPerTree, coolPerRiver, bldRad, treeRad, riverRad);
}
ARSCITY_EXPORT(micro_env_out_temp_ptr) float* micro_env_out_temp_ptr() { return gMicroEnv.outTempC; }
ARSCITY_EXPORT(micro_env_out_grass_hex_ptr) uint32_t* micro_env_out_grass_hex_ptr() { return gMicroEnv.outGrassHex; }
ARSCITY_EXPORT(micro_env_eval_acoustics) int32_t micro_env_eval_acoustics(float windowDampingBiasDba) {
    return gMicroEnv.evaluateBuildingAcoustics(windowDampingBiasDba);
}
ARSCITY_EXPORT(micro_env_out_road_dba_ptr) float* micro_env_out_road_dba_ptr() { return gMicroEnv.outRoadNoiseDba; }
ARSCITY_EXPORT(micro_env_out_act_dba_ptr) float* micro_env_out_act_dba_ptr() { return gMicroEnv.outActivityNoiseDba; }
ARSCITY_EXPORT(micro_env_out_rec_dba_ptr) float* micro_env_out_rec_dba_ptr() { return gMicroEnv.outReceivedNoiseDba; }
ARSCITY_EXPORT(micro_env_out_tree_buf_ptr) float* micro_env_out_tree_buf_ptr() { return gMicroEnv.outTreeBufferDba; }
ARSCITY_EXPORT(micro_env_out_gsb_atten_ptr) float* micro_env_out_gsb_atten_ptr() { return gMicroEnv.outGsbAttenDba; }
ARSCITY_EXPORT(micro_env_out_sni_ok_ptr) uint8_t* micro_env_out_sni_ok_ptr() { return gMicroEnv.outSniCompliant; }
ARSCITY_EXPORT(micro_env_eval_solar) int32_t micro_env_eval_solar(float sunHourWib) {
    return gMicroEnv.evaluateSolarIrradiance(sunHourWib);
}
ARSCITY_EXPORT(micro_env_out_solar_direct_ptr) float* micro_env_out_solar_direct_ptr() { return gMicroEnv.outSolarDirectRatio; }
ARSCITY_EXPORT(micro_env_out_svf_ptr) float* micro_env_out_svf_ptr() { return gMicroEnv.outSkyViewFactor; }

ARSCITY_EXPORT(runoff_struct_reset_runoff) void runoff_struct_reset_runoff() { gRunoffStruct.resetRunoff(); }
ARSCITY_EXPORT(runoff_struct_add_lot) int32_t runoff_struct_add_lot(
    float x, float z, float w, float l, float builtAreaM2, float kdhPct,
    int32_t wellCount, int32_t bioporeCount, float neighborImpactM3Hr
) {
    return gRunoffStruct.addLot(x, z, w, l, builtAreaM2, kdhPct, wellCount, bioporeCount, neighborImpactM3Hr);
}
ARSCITY_EXPORT(runoff_struct_add_mitigation) int32_t runoff_struct_add_mitigation(float x, float z, int32_t typeCode) {
    return gRunoffStruct.addMitigationItem(x, z, typeCode);
}
ARSCITY_EXPORT(runoff_struct_eval_lots) int32_t runoff_struct_eval_lots(float rainfallIntensityMmHr, float wetnessFactor) {
    return gRunoffStruct.evaluateLotsRunoff(rainfallIntensityMmHr, wetnessFactor);
}
ARSCITY_EXPORT(runoff_struct_out_depth_cm_ptr) float* runoff_struct_out_depth_cm_ptr() { return gRunoffStruct.outLotFloodDepthCm; }
ARSCITY_EXPORT(runoff_struct_out_unabsorbed_ptr) float* runoff_struct_out_unabsorbed_ptr() { return gRunoffStruct.outLotUnabsorbedM3; }
ARSCITY_EXPORT(runoff_struct_out_puddle_ptr) float* runoff_struct_out_puddle_ptr() { return gRunoffStruct.outLotPuddleIntensity; }
ARSCITY_EXPORT(runoff_struct_out_risk_ptr) uint8_t* runoff_struct_out_risk_ptr() { return gRunoffStruct.outLotRiskLevel; }

ARSCITY_EXPORT(runoff_struct_reset_structural) void runoff_struct_reset_structural() { gRunoffStruct.resetStructural(); }
ARSCITY_EXPORT(runoff_struct_add_building) int32_t runoff_struct_add_building(
    float w, float l, int32_t floors, float floorH, float overhang,
    int32_t isModularTimber, int32_t isSoftStoryPreset, int32_t isWaterlogged
) {
    return gRunoffStruct.addStructuralBuilding(w, l, floors, floorH, overhang, isModularTimber, isSoftStoryPreset, isWaterlogged);
}
ARSCITY_EXPORT(runoff_struct_eval_structural) int32_t runoff_struct_eval_structural(
    float maxSpanM, float maxAspect, float maxSlenderness, float maxCantileverM
) {
    return gRunoffStruct.evaluateStructuralAndCost(maxSpanM, maxAspect, maxSlenderness, maxCantileverM);
}
ARSCITY_EXPORT(runoff_struct_out_score_ptr) int32_t* runoff_struct_out_score_ptr() { return gRunoffStruct.outStructScore; }
ARSCITY_EXPORT(runoff_struct_out_flags_ptr) uint32_t* runoff_struct_out_flags_ptr() { return gRunoffStruct.outStructFlags; }
ARSCITY_EXPORT(runoff_struct_out_found_depth_ptr) float* runoff_struct_out_found_depth_ptr() { return gRunoffStruct.outFoundationDepthM; }
ARSCITY_EXPORT(runoff_struct_out_cost_idr_ptr) float* runoff_struct_out_cost_idr_ptr() { return gRunoffStruct.outCostMillionsIdr; }

// ==================== WAVE 3 PHASE E: PREFAB, CUSTOM CAD & PLACEMAKING KERNELS ====================

ARSCITY_EXPORT(prefab_arch_build) int32_t prefab_arch_build(
    int32_t archetypeCode, float width, float depth, int32_t floors, float floorH
) {
    return gPrefabArch.buildPrefabArchetype(archetypeCode, width, depth, floors, floorH);
}
ARSCITY_EXPORT(prefab_arch_positions_ptr) float* prefab_arch_positions_ptr() { return gPrefabArch.positions; }
ARSCITY_EXPORT(prefab_arch_normals_ptr) float* prefab_arch_normals_ptr() { return gPrefabArch.normals; }
ARSCITY_EXPORT(prefab_arch_uvs_ptr) float* prefab_arch_uvs_ptr() { return gPrefabArch.uvs; }
ARSCITY_EXPORT(prefab_arch_colors_ptr) float* prefab_arch_colors_ptr() { return gPrefabArch.colors; }
ARSCITY_EXPORT(prefab_arch_indices_ptr) uint32_t* prefab_arch_indices_ptr() { return gPrefabArch.indices; }
ARSCITY_EXPORT(prefab_arch_vert_count) int32_t prefab_arch_vert_count() { return gPrefabArch.outVertCount; }
ARSCITY_EXPORT(prefab_arch_index_count) int32_t prefab_arch_index_count() { return gPrefabArch.outIndexCount; }
ARSCITY_EXPORT(prefab_arch_range_start) int32_t prefab_arch_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::PREFAB_SUB_RANGES) ? gPrefabArch.rangeStart[r] : 0;
}
ARSCITY_EXPORT(prefab_arch_range_count) int32_t prefab_arch_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::PREFAB_SUB_RANGES) ? gPrefabArch.rangeCount[r] : 0;
}

ARSCITY_EXPORT(cad_geo_poly_x_ptr) float* cad_geo_poly_x_ptr() { return gCadGeo.polyX; }
ARSCITY_EXPORT(cad_geo_poly_z_ptr) float* cad_geo_poly_z_ptr() { return gCadGeo.polyZ; }
ARSCITY_EXPORT(cad_geo_build_floor) int32_t cad_geo_build_floor(
    int32_t polyVerts, float baseY, float height, float wallThick, int32_t includeOpenings
) {
    return gCadGeo.buildCustomFloorVolume(polyVerts, baseY, height, wallThick, includeOpenings);
}
ARSCITY_EXPORT(cad_geo_build_wing_roof) int32_t cad_geo_build_wing_roof(
    float mainW, float mainD, float wingW, float wingD,
    float wingOffsetX, float wingOffsetZ, float baseY, float roofH, int32_t isGable
) {
    return gCadGeo.buildCompositeWingRoof(mainW, mainD, wingW, wingD, wingOffsetX, wingOffsetZ, baseY, roofH, isGable);
}
ARSCITY_EXPORT(cad_geo_positions_ptr) float* cad_geo_positions_ptr() { return gCadGeo.positions; }
ARSCITY_EXPORT(cad_geo_normals_ptr) float* cad_geo_normals_ptr() { return gCadGeo.normals; }
ARSCITY_EXPORT(cad_geo_uvs_ptr) float* cad_geo_uvs_ptr() { return gCadGeo.uvs; }
ARSCITY_EXPORT(cad_geo_colors_ptr) float* cad_geo_colors_ptr() { return gCadGeo.colors; }
ARSCITY_EXPORT(cad_geo_indices_ptr) uint32_t* cad_geo_indices_ptr() { return gCadGeo.indices; }
ARSCITY_EXPORT(cad_geo_vert_count) int32_t cad_geo_vert_count() { return gCadGeo.outVertCount; }
ARSCITY_EXPORT(cad_geo_index_count) int32_t cad_geo_index_count() { return gCadGeo.outIndexCount; }
ARSCITY_EXPORT(cad_geo_range_start) int32_t cad_geo_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::CAD_SUB_RANGES) ? gCadGeo.rangeStart[r] : 0;
}
ARSCITY_EXPORT(cad_geo_range_count) int32_t cad_geo_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::CAD_SUB_RANGES) ? gCadGeo.rangeCount[r] : 0;
}

ARSCITY_EXPORT(place_prop_build) int32_t place_prop_build(int32_t propCode, float scale) {
    return gPlaceProp.buildPlacemakingLandmark(propCode, scale);
}
ARSCITY_EXPORT(place_prop_positions_ptr) float* place_prop_positions_ptr() { return gPlaceProp.positions; }
ARSCITY_EXPORT(place_prop_normals_ptr) float* place_prop_normals_ptr() { return gPlaceProp.normals; }
ARSCITY_EXPORT(place_prop_uvs_ptr) float* place_prop_uvs_ptr() { return gPlaceProp.uvs; }
ARSCITY_EXPORT(place_prop_colors_ptr) float* place_prop_colors_ptr() { return gPlaceProp.colors; }
ARSCITY_EXPORT(place_prop_indices_ptr) uint32_t* place_prop_indices_ptr() { return gPlaceProp.indices; }
ARSCITY_EXPORT(place_prop_vert_count) int32_t place_prop_vert_count() { return gPlaceProp.outVertCount; }
ARSCITY_EXPORT(place_prop_index_count) int32_t place_prop_index_count() { return gPlaceProp.outIndexCount; }
ARSCITY_EXPORT(place_prop_range_start) int32_t place_prop_range_start(int32_t r) {
    return (r >= 0 && r < arscity::world::PLACE_SUB_RANGES) ? gPlaceProp.rangeStart[r] : 0;
}
ARSCITY_EXPORT(place_prop_range_count) int32_t place_prop_range_count(int32_t r) {
    return (r >= 0 && r < arscity::world::PLACE_SUB_RANGES) ? gPlaceProp.rangeCount[r] : 0;
}

// ==================== WAVE 3 PHASE F: SUBDIVISION, BRIDGE & ATMOSPHERE KERNELS ====================

ARSCITY_EXPORT(subdiv_reset) void subdiv_reset() { gDistrictSubdiv.reset(); }
ARSCITY_EXPORT(subdiv_poly_x_ptr) float* subdiv_poly_x_ptr() { return gDistrictSubdiv.polyX; }
ARSCITY_EXPORT(subdiv_poly_z_ptr) float* subdiv_poly_z_ptr() { return gDistrictSubdiv.polyZ; }
ARSCITY_EXPORT(subdiv_run) int32_t subdiv_run(
    int32_t polyVerts, int32_t patternMode, int32_t densityMode, int32_t parkingPolicy, float roadWidth
) {
    return gDistrictSubdiv.subdivideDistrict(polyVerts, patternMode, densityMode, parkingPolicy, roadWidth);
}
ARSCITY_EXPORT(subdiv_road_count) int32_t subdiv_road_count() { return gDistrictSubdiv.outRoadCount; }
ARSCITY_EXPORT(subdiv_road_ax_ptr) float* subdiv_road_ax_ptr() { return gDistrictSubdiv.roadAx; }
ARSCITY_EXPORT(subdiv_road_az_ptr) float* subdiv_road_az_ptr() { return gDistrictSubdiv.roadAz; }
ARSCITY_EXPORT(subdiv_road_bx_ptr) float* subdiv_road_bx_ptr() { return gDistrictSubdiv.roadBx; }
ARSCITY_EXPORT(subdiv_road_bz_ptr) float* subdiv_road_bz_ptr() { return gDistrictSubdiv.roadBz; }
ARSCITY_EXPORT(subdiv_road_ped_ptr) uint8_t* subdiv_road_ped_ptr() { return gDistrictSubdiv.roadIsPedestrian; }
ARSCITY_EXPORT(subdiv_cul_de_sac_count) int32_t subdiv_cul_de_sac_count() { return gDistrictSubdiv.outCulDeSacCount; }
ARSCITY_EXPORT(subdiv_cul_de_sac_x) float subdiv_cul_de_sac_x() { return gDistrictSubdiv.outCulDeSacX; }
ARSCITY_EXPORT(subdiv_cul_de_sac_z) float subdiv_cul_de_sac_z() { return gDistrictSubdiv.outCulDeSacZ; }
ARSCITY_EXPORT(subdiv_lot_count) int32_t subdiv_lot_count() { return gDistrictSubdiv.outLotCount; }
ARSCITY_EXPORT(subdiv_lot_cx_ptr) float* subdiv_lot_cx_ptr() { return gDistrictSubdiv.lotCx; }
ARSCITY_EXPORT(subdiv_lot_cz_ptr) float* subdiv_lot_cz_ptr() { return gDistrictSubdiv.lotCz; }
ARSCITY_EXPORT(subdiv_lot_w_ptr) float* subdiv_lot_w_ptr() { return gDistrictSubdiv.lotW; }
ARSCITY_EXPORT(subdiv_lot_d_ptr) float* subdiv_lot_d_ptr() { return gDistrictSubdiv.lotD; }
ARSCITY_EXPORT(subdiv_lot_yaw_ptr) float* subdiv_lot_yaw_ptr() { return gDistrictSubdiv.lotYaw; }
ARSCITY_EXPORT(subdiv_lot_kdb_ptr) float* subdiv_lot_kdb_ptr() { return gDistrictSubdiv.lotKdbPct; }
ARSCITY_EXPORT(subdiv_lot_kdh_ptr) float* subdiv_lot_kdh_ptr() { return gDistrictSubdiv.lotKdhPct; }
ARSCITY_EXPORT(subdiv_lot_park_ptr) float* subdiv_lot_park_ptr() { return gDistrictSubdiv.lotParkAreaM2; }
ARSCITY_EXPORT(subdiv_fence_count) int32_t subdiv_fence_count() { return gDistrictSubdiv.outFenceCount; }
ARSCITY_EXPORT(subdiv_fence_ax_ptr) float* subdiv_fence_ax_ptr() { return gDistrictSubdiv.fenceAx; }
ARSCITY_EXPORT(subdiv_fence_az_ptr) float* subdiv_fence_az_ptr() { return gDistrictSubdiv.fenceAz; }
ARSCITY_EXPORT(subdiv_fence_bx_ptr) float* subdiv_fence_bx_ptr() { return gDistrictSubdiv.fenceBx; }
ARSCITY_EXPORT(subdiv_fence_bz_ptr) float* subdiv_fence_bz_ptr() { return gDistrictSubdiv.fenceBz; }
ARSCITY_EXPORT(subdiv_park_cx) float subdiv_park_cx() { return gDistrictSubdiv.outParkCx; }
ARSCITY_EXPORT(subdiv_park_cz) float subdiv_park_cz() { return gDistrictSubdiv.outParkCz; }
ARSCITY_EXPORT(subdiv_park_radius) float subdiv_park_radius() { return gDistrictSubdiv.outParkRadius; }

ARSCITY_EXPORT(bridge_mesh_sample_x_ptr) float* bridge_mesh_sample_x_ptr() { return gBridgeMesh.sampleX; }
ARSCITY_EXPORT(bridge_mesh_sample_y_ptr) float* bridge_mesh_sample_y_ptr() { return gBridgeMesh.sampleY; }
ARSCITY_EXPORT(bridge_mesh_sample_z_ptr) float* bridge_mesh_sample_z_ptr() { return gBridgeMesh.sampleZ; }
ARSCITY_EXPORT(bridge_mesh_sample_nx_ptr) float* bridge_mesh_sample_nx_ptr() { return gBridgeMesh.sampleNormX; }
ARSCITY_EXPORT(bridge_mesh_sample_nz_ptr) float* bridge_mesh_sample_nz_ptr() { return gBridgeMesh.sampleNormZ; }
ARSCITY_EXPORT(bridge_mesh_sample_dist_ptr) float* bridge_mesh_sample_dist_ptr() { return gBridgeMesh.sampleDist; }
ARSCITY_EXPORT(bridge_mesh_sample_flag_ptr) uint8_t* bridge_mesh_sample_flag_ptr() { return gBridgeMesh.sampleIsBridge; }
ARSCITY_EXPORT(bridge_mesh_build) int32_t bridge_mesh_build(
    int32_t sampleCount, float halfTotalWidth, float deckThick, float girderDepth, float pierSpacingM, int32_t useTerrain
) {
    return gBridgeMesh.buildBridgeSuperstructure(
        sampleCount, halfTotalWidth, deckThick, girderDepth, pierSpacingM,
        useTerrain ? &gTerrain : nullptr
    );
}
ARSCITY_EXPORT(bridge_mesh_positions_ptr) float* bridge_mesh_positions_ptr() { return gBridgeMesh.positions; }
ARSCITY_EXPORT(bridge_mesh_normals_ptr) float* bridge_mesh_normals_ptr() { return gBridgeMesh.normals; }
ARSCITY_EXPORT(bridge_mesh_uvs_ptr) float* bridge_mesh_uvs_ptr() { return gBridgeMesh.uvs; }
ARSCITY_EXPORT(bridge_mesh_colors_ptr) float* bridge_mesh_colors_ptr() { return gBridgeMesh.colors; }
ARSCITY_EXPORT(bridge_mesh_indices_ptr) uint32_t* bridge_mesh_indices_ptr() { return gBridgeMesh.indices; }
ARSCITY_EXPORT(bridge_mesh_vert_count) int32_t bridge_mesh_vert_count() { return gBridgeMesh.outVertCount; }
ARSCITY_EXPORT(bridge_mesh_index_count) int32_t bridge_mesh_index_count() { return gBridgeMesh.outIndexCount; }
ARSCITY_EXPORT(bridge_mesh_pier_count) int32_t bridge_mesh_pier_count() { return gBridgeMesh.outPierCount; }
ARSCITY_EXPORT(bridge_mesh_range_start) int32_t bridge_mesh_range_start(int32_t r) {
    return (r >= 0 && r < arscity::roads::BRIDGE_SUB_RANGES) ? gBridgeMesh.rangeStart[r] : 0;
}
ARSCITY_EXPORT(bridge_mesh_range_count) int32_t bridge_mesh_range_count(int32_t r) {
    return (r >= 0 && r < arscity::roads::BRIDGE_SUB_RANGES) ? gBridgeMesh.rangeCount[r] : 0;
}

ARSCITY_EXPORT(atmo_wx_eval_state) void atmo_wx_eval_state(
    float hourWib, int32_t presetCode, int32_t isRaining, float dtSec, float prevWetness
) {
    gAtmoWx.evaluateAtmosphereState(hourWib, presetCode, isRaining, dtSec, prevWetness);
}
ARSCITY_EXPORT(atmo_wx_sun_dir_ptr) float* atmo_wx_sun_dir_ptr() { return gAtmoWx.outSunDir; }
ARSCITY_EXPORT(atmo_wx_zenith_rgb_ptr) float* atmo_wx_zenith_rgb_ptr() { return gAtmoWx.outZenithRgb; }
ARSCITY_EXPORT(atmo_wx_horizon_rgb_ptr) float* atmo_wx_horizon_rgb_ptr() { return gAtmoWx.outHorizonRgb; }
ARSCITY_EXPORT(atmo_wx_fog_rgb_ptr) float* atmo_wx_fog_rgb_ptr() { return gAtmoWx.outFogRgb; }
ARSCITY_EXPORT(atmo_wx_fog_density) float atmo_wx_fog_density() { return gAtmoWx.outFogDensity; }
ARSCITY_EXPORT(atmo_wx_night_glow) float atmo_wx_night_glow() { return gAtmoWx.outNightGlowFactor; }
ARSCITY_EXPORT(atmo_wx_wetness) float atmo_wx_wetness() { return gAtmoWx.outWetnessFactor; }
ARSCITY_EXPORT(atmo_wx_asphalt_roughness) float atmo_wx_asphalt_roughness() { return gAtmoWx.outAsphaltRoughness; }
ARSCITY_EXPORT(atmo_wx_albedo_scale) float atmo_wx_albedo_scale() { return gAtmoWx.outAlbedoDarkenScale; }
ARSCITY_EXPORT(atmo_wx_wind_strength) float atmo_wx_wind_strength() { return gAtmoWx.outWindStrength; }
ARSCITY_EXPORT(atmo_wx_init_rain) void atmo_wx_init_rain(int32_t count, float camX, float camZ, float boxHalfSize) {
    gAtmoWx.initRainParticles(count, camX, camZ, boxHalfSize);
}
ARSCITY_EXPORT(atmo_wx_step_rain) int32_t atmo_wx_step_rain(
    int32_t count, float dtSec, float camX, float camY, float camZ, float windX, float windZ, float boxHalfSize
) {
    return gAtmoWx.stepRainParticles(count, dtSec, camX, camY, camZ, windX, windZ, boxHalfSize);
}
ARSCITY_EXPORT(atmo_wx_rain_positions_ptr) float* atmo_wx_rain_positions_ptr() { return gAtmoWx.rainPositions; }
ARSCITY_EXPORT(atmo_wx_synth_biome) int32_t atmo_wx_synth_biome(int32_t geoPresetCode, uint32_t seed) {
    return gAtmoWx.synthesizeBiomeHeightfield(&gTerrain, geoPresetCode, seed);
}

// ==================== WAVE 4 PHASE G: ROOF EQUIPMENT, INTERIOR SOLVER & ROOF SUPERSTRUCTURE ====================

ARSCITY_EXPORT(roof_eq_build) int32_t roof_eq_build(
    int32_t presetCode, float roofW, float roofD, float roofBaseY, uint32_t seed
) {
    return gRoofEq.buildEquipmentPack(presetCode, roofW, roofD, roofBaseY, seed);
}
ARSCITY_EXPORT(roof_eq_positions_ptr) float* roof_eq_positions_ptr() { return gRoofEq.positions; }
ARSCITY_EXPORT(roof_eq_normals_ptr) float* roof_eq_normals_ptr() { return gRoofEq.normals; }
ARSCITY_EXPORT(roof_eq_uvs_ptr) float* roof_eq_uvs_ptr() { return gRoofEq.uvs; }
ARSCITY_EXPORT(roof_eq_colors_ptr) float* roof_eq_colors_ptr() { return gRoofEq.colors; }
ARSCITY_EXPORT(roof_eq_indices_ptr) uint32_t* roof_eq_indices_ptr() { return gRoofEq.indices; }
ARSCITY_EXPORT(roof_eq_vert_count) int32_t roof_eq_vert_count() { return gRoofEq.outVertCount; }
ARSCITY_EXPORT(roof_eq_index_count) int32_t roof_eq_index_count() { return gRoofEq.outIndexCount; }
ARSCITY_EXPORT(roof_eq_unit_count) int32_t roof_eq_unit_count() { return gRoofEq.outUnitCount; }
ARSCITY_EXPORT(roof_eq_range_start) int32_t roof_eq_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::ROOFEQ_SUB_RANGES) ? gRoofEq.rangeStart[r] : 0;
}
ARSCITY_EXPORT(roof_eq_range_count) int32_t roof_eq_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::ROOFEQ_SUB_RANGES) ? gRoofEq.rangeCount[r] : 0;
}

ARSCITY_EXPORT(int_layout_solve) int32_t int_layout_solve(
    int32_t buildingTypeCode, float width, float depth, int32_t floorIndex, float floorH, float doorSideAngle, uint32_t seed
) {
    return gIntLayout.solveBuildingFloorplan(buildingTypeCode, width, depth, floorIndex, floorH, doorSideAngle, seed);
}
ARSCITY_EXPORT(int_layout_room_count) int32_t int_layout_room_count() { return gIntLayout.outRoomCount; }
ARSCITY_EXPORT(int_layout_room_type_ptr) int32_t* int_layout_room_type_ptr() { return gIntLayout.roomType; }
ARSCITY_EXPORT(int_layout_room_x0_ptr) float* int_layout_room_x0_ptr() { return gIntLayout.roomX0; }
ARSCITY_EXPORT(int_layout_room_z0_ptr) float* int_layout_room_z0_ptr() { return gIntLayout.roomZ0; }
ARSCITY_EXPORT(int_layout_room_x1_ptr) float* int_layout_room_x1_ptr() { return gIntLayout.roomX1; }
ARSCITY_EXPORT(int_layout_room_z1_ptr) float* int_layout_room_z1_ptr() { return gIntLayout.roomZ1; }
ARSCITY_EXPORT(int_layout_room_door_x_ptr) float* int_layout_room_door_x_ptr() { return gIntLayout.roomDoorX; }
ARSCITY_EXPORT(int_layout_room_door_z_ptr) float* int_layout_room_door_z_ptr() { return gIntLayout.roomDoorZ; }
ARSCITY_EXPORT(int_layout_item_count) int32_t int_layout_item_count() { return gIntLayout.outItemCount; }
ARSCITY_EXPORT(int_layout_item_code_ptr) int32_t* int_layout_item_code_ptr() { return gIntLayout.itemCode; }
ARSCITY_EXPORT(int_layout_item_room_ptr) int32_t* int_layout_item_room_ptr() { return gIntLayout.itemRoomId; }
ARSCITY_EXPORT(int_layout_item_x_ptr) float* int_layout_item_x_ptr() { return gIntLayout.itemX; }
ARSCITY_EXPORT(int_layout_item_y_ptr) float* int_layout_item_y_ptr() { return gIntLayout.itemY; }
ARSCITY_EXPORT(int_layout_item_z_ptr) float* int_layout_item_z_ptr() { return gIntLayout.itemZ; }
ARSCITY_EXPORT(int_layout_item_yaw_ptr) float* int_layout_item_yaw_ptr() { return gIntLayout.itemYaw; }
ARSCITY_EXPORT(int_layout_item_hw_ptr) float* int_layout_item_hw_ptr() { return gIntLayout.itemHalfW; }
ARSCITY_EXPORT(int_layout_item_hd_ptr) float* int_layout_item_hd_ptr() { return gIntLayout.itemHalfD; }
ARSCITY_EXPORT(int_layout_usable_area) float int_layout_usable_area() { return gIntLayout.outUsableAreaM2; }
ARSCITY_EXPORT(int_layout_circulation_pct) float int_layout_circulation_pct() { return gIntLayout.outCirculationPct; }
ARSCITY_EXPORT(int_layout_min_corridor_w) float int_layout_min_corridor_w() { return gIntLayout.outMinCorridorWidth; }

ARSCITY_EXPORT(roof_super_build) int32_t roof_super_build(
    int32_t roofStyleCode, float width, float depth, float baseY, float overhang, float pitchDeg, float ridgeHeight
) {
    return gRoofSuper.buildRoofSuperstructure(roofStyleCode, width, depth, baseY, overhang, pitchDeg, ridgeHeight);
}
ARSCITY_EXPORT(roof_super_positions_ptr) float* roof_super_positions_ptr() { return gRoofSuper.positions; }
ARSCITY_EXPORT(roof_super_normals_ptr) float* roof_super_normals_ptr() { return gRoofSuper.normals; }
ARSCITY_EXPORT(roof_super_uvs_ptr) float* roof_super_uvs_ptr() { return gRoofSuper.uvs; }
ARSCITY_EXPORT(roof_super_colors_ptr) float* roof_super_colors_ptr() { return gRoofSuper.colors; }
ARSCITY_EXPORT(roof_super_indices_ptr) uint32_t* roof_super_indices_ptr() { return gRoofSuper.indices; }
ARSCITY_EXPORT(roof_super_vert_count) int32_t roof_super_vert_count() { return gRoofSuper.outVertCount; }
ARSCITY_EXPORT(roof_super_index_count) int32_t roof_super_index_count() { return gRoofSuper.outIndexCount; }
ARSCITY_EXPORT(roof_super_peak_y) float roof_super_peak_y() { return gRoofSuper.outPeakY; }
ARSCITY_EXPORT(roof_super_range_start) int32_t roof_super_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::ROOFSUPER_SUB_RANGES) ? gRoofSuper.rangeStart[r] : 0;
}
ARSCITY_EXPORT(roof_super_range_count) int32_t roof_super_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::ROOFSUPER_SUB_RANGES) ? gRoofSuper.rangeCount[r] : 0;
}

// ==================== WAVE 4 PHASE H: AUDIO DSP, ARCH PBR ATLAS & SPRING/FP KINEMATICS ====================

ARSCITY_EXPORT(audio_dsp_synth) int32_t audio_dsp_synth(
    int32_t soundCode, int32_t frameCount, float sampleRate, float intensity, float windSpeed, uint32_t seed
) {
    return gAudioDsp.synthesizeSoundEffect(soundCode, frameCount, sampleRate, intensity, windSpeed, seed);
}
ARSCITY_EXPORT(audio_dsp_left_ptr) float* audio_dsp_left_ptr() { return gAudioDsp.outLeft; }
ARSCITY_EXPORT(audio_dsp_right_ptr) float* audio_dsp_right_ptr() { return gAudioDsp.outRight; }
ARSCITY_EXPORT(audio_dsp_rms) float audio_dsp_rms() { return gAudioDsp.outRms; }
ARSCITY_EXPORT(audio_dsp_peak) float audio_dsp_peak() { return gAudioDsp.outPeak; }

ARSCITY_EXPORT(pbr_atlas_generate) int32_t pbr_atlas_generate(
    int32_t matCode, int32_t dim, float wetnessFactor, uint32_t seed
) {
    return gPbrAtlas.generateArchitecturalMaterial(matCode, dim, wetnessFactor, seed);
}
ARSCITY_EXPORT(pbr_atlas_albedo_ptr) uint8_t* pbr_atlas_albedo_ptr() { return gPbrAtlas.outAlbedoRgba; }
ARSCITY_EXPORT(pbr_atlas_roughness_ptr) uint8_t* pbr_atlas_roughness_ptr() { return gPbrAtlas.outRoughnessU8; }
ARSCITY_EXPORT(pbr_atlas_height_ptr) uint8_t* pbr_atlas_height_ptr() { return gPbrAtlas.outHeightU8; }
ARSCITY_EXPORT(pbr_atlas_min_rough) float pbr_atlas_min_rough() { return gPbrAtlas.outMinRoughness; }
ARSCITY_EXPORT(pbr_atlas_mean_rough) float pbr_atlas_mean_rough() { return gPbrAtlas.outMeanRoughness; }
ARSCITY_EXPORT(pbr_atlas_max_rough) float pbr_atlas_max_rough() { return gPbrAtlas.outMaxRoughness; }

ARSCITY_EXPORT(spring_kin_reset_springs) void spring_kin_reset_springs() { gSpringKin.resetSprings(); }
ARSCITY_EXPORT(spring_kin_pos_ptr) float* spring_kin_pos_ptr() { return gSpringKin.spPos; }
ARSCITY_EXPORT(spring_kin_vel_ptr) float* spring_kin_vel_ptr() { return gSpringKin.spVel; }
ARSCITY_EXPORT(spring_kin_target_ptr) float* spring_kin_target_ptr() { return gSpringKin.spTarget; }
ARSCITY_EXPORT(spring_kin_stiffness_ptr) float* spring_kin_stiffness_ptr() { return gSpringKin.spStiffness; }
ARSCITY_EXPORT(spring_kin_damping_ptr) float* spring_kin_damping_ptr() { return gSpringKin.spDamping; }
ARSCITY_EXPORT(spring_kin_active_ptr) uint8_t* spring_kin_active_ptr() { return gSpringKin.spActive; }
ARSCITY_EXPORT(spring_kin_step_batch) int32_t spring_kin_step_batch(int32_t count, float dtSec) {
    return gSpringKin.stepSpringBatch(count, dtSec);
}
ARSCITY_EXPORT(spring_kin_step_orbit) void spring_kin_step_orbit(
    float goalTx, float goalTy, float goalTz, float goalRadius, float goalTheta, float goalPhi,
    float mapSize, float dampingFactor, float dtSec
) {
    gSpringKin.stepOrbitCameraSpring(goalTx, goalTy, goalTz, goalRadius, goalTheta, goalPhi, mapSize, dampingFactor, dtSec);
}
ARSCITY_EXPORT(spring_kin_cam_tx) float spring_kin_cam_tx() { return gSpringKin.camTargetX; }
ARSCITY_EXPORT(spring_kin_cam_tz) float spring_kin_cam_tz() { return gSpringKin.camTargetZ; }
ARSCITY_EXPORT(spring_kin_cam_radius) float spring_kin_cam_radius() { return gSpringKin.camRadius; }
ARSCITY_EXPORT(spring_kin_reset_obbs) void spring_kin_reset_obbs() { gSpringKin.resetObbColliders(); }
ARSCITY_EXPORT(spring_kin_add_obb) int32_t spring_kin_add_obb(
    float cx, float cz, float halfW, float halfD, float yaw, float minY, float maxY, int32_t hasDoorway
) {
    return gSpringKin.addObbCollider(cx, cz, halfW, halfD, yaw, minY, maxY, static_cast<uint8_t>(hasDoorway ? 1 : 0));
}
ARSCITY_EXPORT(spring_kin_solve_fp) int32_t spring_kin_solve_fp(
    float curX, float curY, float curZ, float curVelY, float curHeading, float curSpeed,
    float wishFwd, float wishRight, float wishSteer, float dtSec,
    float eyeHeight, float playerRadius, float mapSize,
    int32_t xRayGhost, int32_t jumpPressed, int32_t drivingMode, int32_t useTerrain
) {
    return gSpringKin.solveFirstPersonStep(
        curX, curY, curZ, curVelY, curHeading, curSpeed,
        wishFwd, wishRight, wishSteer, dtSec,
        eyeHeight, playerRadius, mapSize,
        xRayGhost, jumpPressed, drivingMode,
        useTerrain ? &gTerrain : nullptr
    );
}
ARSCITY_EXPORT(spring_kin_fp_x) float spring_kin_fp_x() { return gSpringKin.fpOutX; }
ARSCITY_EXPORT(spring_kin_fp_y) float spring_kin_fp_y() { return gSpringKin.fpOutY; }
ARSCITY_EXPORT(spring_kin_fp_z) float spring_kin_fp_z() { return gSpringKin.fpOutZ; }
ARSCITY_EXPORT(spring_kin_fp_vel_y) float spring_kin_fp_vel_y() { return gSpringKin.fpOutVelY; }
ARSCITY_EXPORT(spring_kin_fp_heading) float spring_kin_fp_heading() { return gSpringKin.fpOutHeading; }
ARSCITY_EXPORT(spring_kin_fp_speed) float spring_kin_fp_speed() { return gSpringKin.fpOutSpeed; }
ARSCITY_EXPORT(spring_kin_fp_pitch) float spring_kin_fp_pitch() { return gSpringKin.fpOutPitch; }
ARSCITY_EXPORT(spring_kin_fp_roll) float spring_kin_fp_roll() { return gSpringKin.fpOutRoll; }
ARSCITY_EXPORT(spring_kin_fp_collided) int32_t spring_kin_fp_collided() { return gSpringKin.fpOutCollided; }

// ==================== WAVE 4 PHASE I: BINARY SNAPSHOT CODEC, LOT EVAL & ROAD SPLINES ====================

ARSCITY_EXPORT(city_bin_reset) void city_bin_reset() { gCityBin.reset(); }
ARSCITY_EXPORT(city_bin_data_ptr) uint8_t* city_bin_data_ptr() { return gCityBin.binData; }
ARSCITY_EXPORT(city_bin_set_meta) void city_bin_set_meta(float mapSize, int32_t geo, int32_t atmo, float hourWib, int32_t segs) {
    gCityBin.metaMapSize = mapSize;
    gCityBin.metaGeoPreset = geo;
    gCityBin.metaAtmoPreset = atmo;
    gCityBin.metaHourWib = hourWib;
    gCityBin.metaTerrainSegs = segs;
}
ARSCITY_EXPORT(city_bin_set_counts) void city_bin_set_counts(int32_t tv, int32_t nc, int32_t ec, int32_t bc, int32_t lc) {
    gCityBin.terrainVertCount = tv;
    gCityBin.nodeCount = nc;
    gCityBin.edgeCount = ec;
    gCityBin.bldCount = bc;
    gCityBin.lotCount = lc;
}
ARSCITY_EXPORT(city_bin_terrain_cm_ptr) int16_t* city_bin_terrain_cm_ptr() { return gCityBin.terrainCm; }
ARSCITY_EXPORT(city_bin_node_x_ptr) float* city_bin_node_x_ptr() { return gCityBin.nodeX; }
ARSCITY_EXPORT(city_bin_node_y_ptr) float* city_bin_node_y_ptr() { return gCityBin.nodeY; }
ARSCITY_EXPORT(city_bin_node_z_ptr) float* city_bin_node_z_ptr() { return gCityBin.nodeZ; }
ARSCITY_EXPORT(city_bin_edge_s_ptr) int32_t* city_bin_edge_s_ptr() { return gCityBin.edgeStartNode; }
ARSCITY_EXPORT(city_bin_edge_e_ptr) int32_t* city_bin_edge_e_ptr() { return gCityBin.edgeEndNode; }
ARSCITY_EXPORT(city_bin_edge_t_ptr) int32_t* city_bin_edge_t_ptr() { return gCityBin.edgeTypeCode; }
ARSCITY_EXPORT(city_bin_bld_x_ptr) float* city_bin_bld_x_ptr() { return gCityBin.bldX; }
ARSCITY_EXPORT(city_bin_bld_y_ptr) float* city_bin_bld_y_ptr() { return gCityBin.bldY; }
ARSCITY_EXPORT(city_bin_bld_z_ptr) float* city_bin_bld_z_ptr() { return gCityBin.bldZ; }
ARSCITY_EXPORT(city_bin_bld_yaw_ptr) float* city_bin_bld_yaw_ptr() { return gCityBin.bldYaw; }
ARSCITY_EXPORT(city_bin_bld_w_ptr) float* city_bin_bld_w_ptr() { return gCityBin.bldW; }
ARSCITY_EXPORT(city_bin_bld_d_ptr) float* city_bin_bld_d_ptr() { return gCityBin.bldD; }
ARSCITY_EXPORT(city_bin_bld_floors_ptr) int32_t* city_bin_bld_floors_ptr() { return gCityBin.bldFloors; }
ARSCITY_EXPORT(city_bin_bld_hash_ptr) uint32_t* city_bin_bld_hash_ptr() { return gCityBin.bldPresetHash; }
ARSCITY_EXPORT(city_bin_lot_cx_ptr) float* city_bin_lot_cx_ptr() { return gCityBin.lotCx; }
ARSCITY_EXPORT(city_bin_lot_cz_ptr) float* city_bin_lot_cz_ptr() { return gCityBin.lotCz; }
ARSCITY_EXPORT(city_bin_lot_w_ptr) float* city_bin_lot_w_ptr() { return gCityBin.lotW; }
ARSCITY_EXPORT(city_bin_lot_d_ptr) float* city_bin_lot_d_ptr() { return gCityBin.lotD; }
ARSCITY_EXPORT(city_bin_lot_zone_ptr) int32_t* city_bin_lot_zone_ptr() { return gCityBin.lotZoneCode; }
ARSCITY_EXPORT(city_bin_encode) int32_t city_bin_encode() { return gCityBin.encodeSnapshot(); }
ARSCITY_EXPORT(city_bin_decode) int32_t city_bin_decode(int32_t byteLen) { return gCityBin.decodeSnapshot(byteLen); }
ARSCITY_EXPORT(city_bin_checksum) uint32_t city_bin_checksum() { return gCityBin.outChecksum; }
ARSCITY_EXPORT(city_bin_map_size) float city_bin_map_size() { return gCityBin.metaMapSize; }
ARSCITY_EXPORT(city_bin_bld_count) int32_t city_bin_bld_count() { return gCityBin.bldCount; }
ARSCITY_EXPORT(city_bin_node_count) int32_t city_bin_node_count() { return gCityBin.nodeCount; }

ARSCITY_EXPORT(lot_eval_reset) void lot_eval_reset() { gLotEval.reset(); }
ARSCITY_EXPORT(lot_eval_set_counts) void lot_eval_set_counts(int32_t nl, int32_t nb) {
    gLotEval.lotCount = nl;
    gLotEval.bldCount = nb;
}
ARSCITY_EXPORT(lot_eval_lot_cx_ptr) float* lot_eval_lot_cx_ptr() { return gLotEval.lotCx; }
ARSCITY_EXPORT(lot_eval_lot_cz_ptr) float* lot_eval_lot_cz_ptr() { return gLotEval.lotCz; }
ARSCITY_EXPORT(lot_eval_lot_w_ptr) float* lot_eval_lot_w_ptr() { return gLotEval.lotW; }
ARSCITY_EXPORT(lot_eval_lot_d_ptr) float* lot_eval_lot_d_ptr() { return gLotEval.lotD; }
ARSCITY_EXPORT(lot_eval_lot_yaw_ptr) float* lot_eval_lot_yaw_ptr() { return gLotEval.lotYaw; }
ARSCITY_EXPORT(lot_eval_lot_max_kdb_ptr) float* lot_eval_lot_max_kdb_ptr() { return gLotEval.lotMaxKdb; }
ARSCITY_EXPORT(lot_eval_lot_max_klb_ptr) float* lot_eval_lot_max_klb_ptr() { return gLotEval.lotMaxKlb; }
ARSCITY_EXPORT(lot_eval_lot_min_kdh_ptr) float* lot_eval_lot_min_kdh_ptr() { return gLotEval.lotMinKdh; }
ARSCITY_EXPORT(lot_eval_lot_gsb_front_ptr) float* lot_eval_lot_gsb_front_ptr() { return gLotEval.lotMinGsbFront; }
ARSCITY_EXPORT(lot_eval_lot_gsb_side_ptr) float* lot_eval_lot_gsb_side_ptr() { return gLotEval.lotMinGsbSide; }
ARSCITY_EXPORT(lot_eval_lot_max_fl_ptr) int32_t* lot_eval_lot_max_fl_ptr() { return gLotEval.lotMaxFloors; }
ARSCITY_EXPORT(lot_eval_lot_req_park_ptr) int32_t* lot_eval_lot_req_park_ptr() { return gLotEval.lotReqParking; }
ARSCITY_EXPORT(lot_eval_lot_has_park_ptr) int32_t* lot_eval_lot_has_park_ptr() { return gLotEval.lotHasParking; }
ARSCITY_EXPORT(lot_eval_lot_paved_ptr) float* lot_eval_lot_paved_ptr() { return gLotEval.lotPavedArea; }
ARSCITY_EXPORT(lot_eval_bld_cx_ptr) float* lot_eval_bld_cx_ptr() { return gLotEval.bldCx; }
ARSCITY_EXPORT(lot_eval_bld_cz_ptr) float* lot_eval_bld_cz_ptr() { return gLotEval.bldCz; }
ARSCITY_EXPORT(lot_eval_bld_w_ptr) float* lot_eval_bld_w_ptr() { return gLotEval.bldW; }
ARSCITY_EXPORT(lot_eval_bld_d_ptr) float* lot_eval_bld_d_ptr() { return gLotEval.bldD; }
ARSCITY_EXPORT(lot_eval_bld_floors_ptr) int32_t* lot_eval_bld_floors_ptr() { return gLotEval.bldFloors; }
ARSCITY_EXPORT(lot_eval_run) int32_t lot_eval_run() { return gLotEval.evaluateAllLots(); }
ARSCITY_EXPORT(lot_eval_out_kdb_ptr) float* lot_eval_out_kdb_ptr() { return gLotEval.outKdbPct; }
ARSCITY_EXPORT(lot_eval_out_klb_ptr) float* lot_eval_out_klb_ptr() { return gLotEval.outKlb; }
ARSCITY_EXPORT(lot_eval_out_kdh_ptr) float* lot_eval_out_kdh_ptr() { return gLotEval.outKdhPct; }
ARSCITY_EXPORT(lot_eval_out_runoff_ptr) float* lot_eval_out_runoff_ptr() { return gLotEval.outRunoffCoeff; }
ARSCITY_EXPORT(lot_eval_out_score_ptr) float* lot_eval_out_score_ptr() { return gLotEval.outAestheticScore; }
ARSCITY_EXPORT(lot_eval_out_v_mask_ptr) uint32_t* lot_eval_out_v_mask_ptr() { return gLotEval.outViolationMask; }
ARSCITY_EXPORT(lot_eval_mean_score) float lot_eval_mean_score() { return gLotEval.outCityMeanScore; }
ARSCITY_EXPORT(lot_eval_compliant_count) int32_t lot_eval_compliant_count() { return gLotEval.outCompliantLotCount; }

ARSCITY_EXPORT(road_spline_reset) void road_spline_reset() { gRoadSpline.reset(); }
ARSCITY_EXPORT(road_spline_set_ctrl_count) void road_spline_set_ctrl_count(int32_t c) { gRoadSpline.ctrlCount = c; }
ARSCITY_EXPORT(road_spline_ctrl_x_ptr) float* road_spline_ctrl_x_ptr() { return gRoadSpline.ctrlX; }
ARSCITY_EXPORT(road_spline_ctrl_z_ptr) float* road_spline_ctrl_z_ptr() { return gRoadSpline.ctrlZ; }
ARSCITY_EXPORT(road_spline_sample) int32_t road_spline_sample(int32_t sampleCount, float bridgeDeckLiftY, int32_t useTerrain) {
    return gRoadSpline.sampleRoadSpline(sampleCount, bridgeDeckLiftY, useTerrain ? &gTerrain : nullptr);
}
ARSCITY_EXPORT(road_spline_out_x_ptr) float* road_spline_out_x_ptr() { return gRoadSpline.outX; }
ARSCITY_EXPORT(road_spline_out_y_ptr) float* road_spline_out_y_ptr() { return gRoadSpline.outY; }
ARSCITY_EXPORT(road_spline_out_z_ptr) float* road_spline_out_z_ptr() { return gRoadSpline.outZ; }
ARSCITY_EXPORT(road_spline_out_tx_ptr) float* road_spline_out_tx_ptr() { return gRoadSpline.outTanX; }
ARSCITY_EXPORT(road_spline_out_tz_ptr) float* road_spline_out_tz_ptr() { return gRoadSpline.outTanZ; }
ARSCITY_EXPORT(road_spline_out_nx_ptr) float* road_spline_out_nx_ptr() { return gRoadSpline.outNormX; }
ARSCITY_EXPORT(road_spline_out_nz_ptr) float* road_spline_out_nz_ptr() { return gRoadSpline.outNormZ; }
ARSCITY_EXPORT(road_spline_out_dist_ptr) float* road_spline_out_dist_ptr() { return gRoadSpline.outArcDist; }
ARSCITY_EXPORT(road_spline_out_curv_ptr) float* road_spline_out_curv_ptr() { return gRoadSpline.outCurvature; }
ARSCITY_EXPORT(road_spline_total_len) float road_spline_total_len() { return gRoadSpline.outTotalLength; }
ARSCITY_EXPORT(road_spline_min_radius) float road_spline_min_radius() { return gRoadSpline.outMinTurnRadius; }
ARSCITY_EXPORT(road_spline_max_slope_pct) float road_spline_max_slope_pct() { return gRoadSpline.outMaxSlopePct; }
ARSCITY_EXPORT(road_spline_solve_fillet) int32_t road_spline_solve_fillet(
    float cornerX, float cornerZ, float dirAx, float dirAz, float dirBx, float dirBz, float filletRadius
) {
    return gRoadSpline.solveIntersectionFillet(cornerX, cornerZ, dirAx, dirAz, dirBx, dirBz, filletRadius);
}
ARSCITY_EXPORT(road_spline_fillet_cx) float road_spline_fillet_cx() { return gRoadSpline.outFilletCx; }
ARSCITY_EXPORT(road_spline_fillet_cz) float road_spline_fillet_cz() { return gRoadSpline.outFilletCz; }
ARSCITY_EXPORT(road_spline_fillet_sweep) float road_spline_fillet_sweep() { return gRoadSpline.outFilletSweepRad; }

// ==================== WAVE 4 PHASE J: CATALOG, GIZMO/SAT, SOLAR/VENT & HYDRAULIC MAP GEN ====================

ARSCITY_EXPORT(cat_param_reset) void cat_param_reset() { gCatParam.reset(); }
ARSCITY_EXPORT(cat_param_load_canonical) int32_t cat_param_load_canonical() { return gCatParam.loadCanonicalTemplates(); }
ARSCITY_EXPORT(cat_param_match) int32_t cat_param_match(
    float lotW, float lotD, uint32_t zoneBitMask, float maxKdbPct, float maxKlb, int32_t maxFloors, int32_t maxResults
) {
    return gCatParam.matchCatalogForLot(lotW, lotD, zoneBitMask, maxKdbPct, maxKlb, maxFloors, maxResults);
}
ARSCITY_EXPORT(cat_param_out_idx_ptr) int32_t* cat_param_out_idx_ptr() { return gCatParam.outMatchIdx; }
ARSCITY_EXPORT(cat_param_out_score_ptr) float* cat_param_out_score_ptr() { return gCatParam.outMatchScore; }
ARSCITY_EXPORT(cat_param_out_rec_w_ptr) float* cat_param_out_rec_w_ptr() { return gCatParam.outRecW; }
ARSCITY_EXPORT(cat_param_out_rec_d_ptr) float* cat_param_out_rec_d_ptr() { return gCatParam.outRecD; }
ARSCITY_EXPORT(cat_param_out_rec_fl_ptr) int32_t* cat_param_out_rec_fl_ptr() { return gCatParam.outRecFloors; }
ARSCITY_EXPORT(cat_param_out_capex_ptr) float* cat_param_out_capex_ptr() { return gCatParam.outEstCapexIdrM; }

ARSCITY_EXPORT(gizmo_ray_reset) void gizmo_ray_reset() { gGizmoRay.reset(); }
ARSCITY_EXPORT(gizmo_ray_add_edge) int32_t gizmo_ray_add_edge(float ax, float az, float bx, float bz, float halfW) {
    return gGizmoRay.addSnapEdge(ax, az, bx, bz, halfW);
}
ARSCITY_EXPORT(gizmo_ray_add_obb) int32_t gizmo_ray_add_obb(float cx, float cz, float halfW, float halfD, float yaw) {
    return gGizmoRay.addPlacedObb(cx, cz, halfW, halfD, yaw);
}
ARSCITY_EXPORT(gizmo_ray_intersect_plane) int32_t gizmo_ray_intersect_plane(
    float ox, float oy, float oz, float dx, float dy, float dz, float planeY
) {
    return gGizmoRay.intersectRayPlaneY(ox, oy, oz, dx, dy, dz, planeY);
}
ARSCITY_EXPORT(gizmo_ray_intersect_obb) int32_t gizmo_ray_intersect_obb(
    float ox, float oy, float oz, float dx, float dy, float dz,
    float bcx, float bcy, float bcz, float hw, float hh, float hd, float yaw
) {
    return gGizmoRay.intersectRayObb3D(ox, oy, oz, dx, dy, dz, bcx, bcy, bcz, hw, hh, hd, yaw);
}
ARSCITY_EXPORT(gizmo_ray_hit_x) float gizmo_ray_hit_x() { return gGizmoRay.outHitX; }
ARSCITY_EXPORT(gizmo_ray_hit_y) float gizmo_ray_hit_y() { return gGizmoRay.outHitY; }
ARSCITY_EXPORT(gizmo_ray_hit_z) float gizmo_ray_hit_z() { return gGizmoRay.outHitZ; }
ARSCITY_EXPORT(gizmo_ray_solve_snap) int32_t gizmo_ray_solve_snap(
    float candX, float candZ, float candYaw, float candHalfW, float candHalfD,
    float setbackM, float snapThresholdM, float gridStepM
) {
    return gGizmoRay.solveMagneticSnapAndSat(candX, candZ, candYaw, candHalfW, candHalfD, setbackM, snapThresholdM, gridStepM);
}
ARSCITY_EXPORT(gizmo_ray_snap_x) float gizmo_ray_snap_x() { return gGizmoRay.outSnappedX; }
ARSCITY_EXPORT(gizmo_ray_snap_z) float gizmo_ray_snap_z() { return gGizmoRay.outSnappedZ; }
ARSCITY_EXPORT(gizmo_ray_snap_yaw) float gizmo_ray_snap_yaw() { return gGizmoRay.outSnappedYaw; }
ARSCITY_EXPORT(gizmo_ray_did_snap) int32_t gizmo_ray_did_snap() { return gGizmoRay.outDidSnap; }
ARSCITY_EXPORT(gizmo_ray_sat_collided) int32_t gizmo_ray_sat_collided() { return gGizmoRay.outSatCollided; }

ARSCITY_EXPORT(solar_vent_reset) void solar_vent_reset() { gSolarVent.reset(); }
ARSCITY_EXPORT(solar_vent_set_bld_count) void solar_vent_set_bld_count(int32_t n) { gSolarVent.bldCount = n; }
ARSCITY_EXPORT(solar_vent_bld_cx_ptr) float* solar_vent_bld_cx_ptr() { return gSolarVent.bldCx; }
ARSCITY_EXPORT(solar_vent_bld_cz_ptr) float* solar_vent_bld_cz_ptr() { return gSolarVent.bldCz; }
ARSCITY_EXPORT(solar_vent_bld_w_ptr) float* solar_vent_bld_w_ptr() { return gSolarVent.bldW; }
ARSCITY_EXPORT(solar_vent_bld_d_ptr) float* solar_vent_bld_d_ptr() { return gSolarVent.bldD; }
ARSCITY_EXPORT(solar_vent_bld_h_ptr) float* solar_vent_bld_h_ptr() { return gSolarVent.bldHeight; }
ARSCITY_EXPORT(solar_vent_bld_heat_ptr) float* solar_vent_bld_heat_ptr() { return gSolarVent.bldHeatScore; }
ARSCITY_EXPORT(solar_vent_eval) float solar_vent_eval(
    float hourWib, int32_t dayOfYear, float windAzimuthRad, float cityMeanKdhPct, float walkabilityScore
) {
    return gSolarVent.evaluateUrbanSolarVentAndScore(hourWib, dayOfYear, windAzimuthRad, cityMeanKdhPct, walkabilityScore);
}
ARSCITY_EXPORT(solar_vent_alt_deg) float solar_vent_alt_deg() { return gSolarVent.outSolarAltDeg; }
ARSCITY_EXPORT(solar_vent_azim_deg) float solar_vent_azim_deg() { return gSolarVent.outSolarAzimDeg; }
ARSCITY_EXPORT(solar_vent_dni) float solar_vent_dni() { return gSolarVent.outDniWm2; }
ARSCITY_EXPORT(solar_vent_pv_kwh) float solar_vent_pv_kwh() { return gSolarVent.outAnnualPvKwh; }
ARSCITY_EXPORT(solar_vent_city_score) float solar_vent_city_score() { return gSolarVent.outCityScore; }
ARSCITY_EXPORT(solar_vent_permeability) float solar_vent_permeability() { return gSolarVent.outWindCorridorPermeability; }

ARSCITY_EXPORT(map_gen_reset) void map_gen_reset() { gMapGen.reset(); }
ARSCITY_EXPORT(map_gen_erode_terrain) int32_t map_gen_erode_terrain(
    int32_t contourStyle, int32_t erosionDroplets, uint32_t seed
) {
    return gMapGen.generateAndErodeTerrain(&gTerrain, contourStyle, erosionDroplets, seed);
}
ARSCITY_EXPORT(map_gen_skeleton) int32_t map_gen_skeleton(
    int32_t patternCode, float mapSize, int32_t riverMode, uint32_t seed
) {
    return gMapGen.generateUrbanSkeleton(patternCode, mapSize, riverMode, seed);
}
ARSCITY_EXPORT(map_gen_road_ax_ptr) float* map_gen_road_ax_ptr() { return gMapGen.roadAx; }
ARSCITY_EXPORT(map_gen_road_az_ptr) float* map_gen_road_az_ptr() { return gMapGen.roadAz; }
ARSCITY_EXPORT(map_gen_road_bx_ptr) float* map_gen_road_bx_ptr() { return gMapGen.roadBx; }
ARSCITY_EXPORT(map_gen_road_bz_ptr) float* map_gen_road_bz_ptr() { return gMapGen.roadBz; }
ARSCITY_EXPORT(map_gen_road_type_ptr) int32_t* map_gen_road_type_ptr() { return gMapGen.roadTypeCode; }
ARSCITY_EXPORT(map_gen_min_h) float map_gen_min_h() { return gMapGen.outMinHeight; }
ARSCITY_EXPORT(map_gen_max_h) float map_gen_max_h() { return gMapGen.outMaxHeight; }
ARSCITY_EXPORT(map_gen_mean_slope) float map_gen_mean_slope() { return gMapGen.outMeanSlopeDeg; }

// ==================== WAVE 4 PHASE K: SKYDOME, CITY ECONOMY, BIOME FLORA & CURTAIN WALL ====================

ARSCITY_EXPORT(sky_light_eval) void sky_light_eval(float hourWib, int32_t isFoggyOrRainy, float exposureBiasEv) {
    gSkyLight.evaluateSkyLighting(hourWib, isFoggyOrRainy, exposureBiasEv);
}
ARSCITY_EXPORT(sky_light_build_stars) int32_t sky_light_build_stars(int32_t count, float domeRadius, uint32_t seed) {
    return gSkyLight.buildStarfieldDome(count, domeRadius, seed);
}
ARSCITY_EXPORT(sky_light_zenith_ptr) float* sky_light_zenith_ptr() { return gSkyLight.outSkyZenithRgb; }
ARSCITY_EXPORT(sky_light_horizon_ptr) float* sky_light_horizon_ptr() { return gSkyLight.outSkyHorizonRgb; }
ARSCITY_EXPORT(sky_light_sun_col_ptr) float* sky_light_sun_col_ptr() { return gSkyLight.outSunColorRgb; }
ARSCITY_EXPORT(sky_light_sun_intensity) float sky_light_sun_intensity() { return gSkyLight.outSunIntensity; }
ARSCITY_EXPORT(sky_light_hemi_intensity) float sky_light_hemi_intensity() { return gSkyLight.outHemiIntensity; }
ARSCITY_EXPORT(sky_light_star_vis) float sky_light_star_vis() { return gSkyLight.outStarVisibility; }
ARSCITY_EXPORT(sky_light_window_glow) float sky_light_window_glow() { return gSkyLight.outWindowGlowFactor; }
ARSCITY_EXPORT(sky_light_window_kelvin_ptr) float* sky_light_window_kelvin_ptr() { return gSkyLight.outWindowKelvinRgb; }
ARSCITY_EXPORT(sky_light_star_x_ptr) float* sky_light_star_x_ptr() { return gSkyLight.starPosX; }
ARSCITY_EXPORT(sky_light_star_y_ptr) float* sky_light_star_y_ptr() { return gSkyLight.starPosY; }
ARSCITY_EXPORT(sky_light_star_z_ptr) float* sky_light_star_z_ptr() { return gSkyLight.starPosZ; }
ARSCITY_EXPORT(sky_light_star_bright_ptr) float* sky_light_star_bright_ptr() { return gSkyLight.starBrightness; }
ARSCITY_EXPORT(sky_light_star_count) int32_t sky_light_star_count() { return gSkyLight.outStarCount; }

ARSCITY_EXPORT(city_econ_reset) void city_econ_reset() { gCityEcon.reset(); }
ARSCITY_EXPORT(city_econ_add_building) int32_t city_econ_add_building(
    float x, float z, float footprintM2, int32_t floors, int32_t zoneClass
) {
    return gCityEcon.addBuilding(x, z, footprintM2, floors, zoneClass);
}
ARSCITY_EXPORT(city_econ_add_stop) int32_t city_econ_add_stop(float x, float z) {
    return gCityEcon.addTransitStop(x, z);
}
ARSCITY_EXPORT(city_econ_evaluate) float city_econ_evaluate(float cityGreenKdhPct, float renewableSolarKwhYr) {
    return gCityEcon.evaluateCityEconomy(cityGreenKdhPct, renewableSolarKwhYr);
}
ARSCITY_EXPORT(city_econ_total_capex) float city_econ_total_capex() { return gCityEcon.outTotalCapexIdrM; }
ARSCITY_EXPORT(city_econ_annual_tax) float city_econ_annual_tax() { return gCityEcon.outAnnualTaxIdrM; }
ARSCITY_EXPORT(city_econ_population) float city_econ_population() { return gCityEcon.outEstimatedPop; }
ARSCITY_EXPORT(city_econ_jobs) float city_econ_jobs() { return gCityEcon.outEstimatedJobs; }
ARSCITY_EXPORT(city_econ_power_kva) float city_econ_power_kva() { return gCityEcon.outPowerPeakKva; }
ARSCITY_EXPORT(city_econ_water_m3d) float city_econ_water_m3d() { return gCityEcon.outWaterDemandM3Day; }
ARSCITY_EXPORT(city_econ_transit_cov_pct) float city_econ_transit_cov_pct() { return gCityEcon.outTransitCoveragePct; }
ARSCITY_EXPORT(city_econ_sustainability) float city_econ_sustainability() { return gCityEcon.outSustainabilityIndex; }

ARSCITY_EXPORT(biome_layout_reset) void biome_layout_reset() { gBiomeLayout.reset(); }
ARSCITY_EXPORT(biome_layout_add_road) int32_t biome_layout_add_road(float ax, float az, float bx, float bz, float halfW) {
    return gBiomeLayout.addExclusionRoad(ax, az, bx, bz, halfW);
}
ARSCITY_EXPORT(biome_layout_add_obb) int32_t biome_layout_add_obb(float cx, float cz, float halfW, float halfD, float yaw) {
    return gBiomeLayout.addExclusionObb(cx, cz, halfW, halfD, yaw);
}
ARSCITY_EXPORT(biome_layout_scatter) int32_t biome_layout_scatter(
    float minX, float maxX, float minZ, float maxZ, int32_t maxTrees, uint32_t seed
) {
    return gBiomeLayout.scatterBiomeFloraInRegion(&gTerrain, minX, maxX, minZ, maxZ, maxTrees, seed);
}
ARSCITY_EXPORT(biome_layout_resnap) int32_t biome_layout_resnap() {
    return gBiomeLayout.resnapPropsToTerrain(&gTerrain);
}
ARSCITY_EXPORT(biome_layout_count) int32_t biome_layout_count() { return gBiomeLayout.propCount; }
ARSCITY_EXPORT(biome_layout_x_ptr) float* biome_layout_x_ptr() { return gBiomeLayout.propX; }
ARSCITY_EXPORT(biome_layout_y_ptr) float* biome_layout_y_ptr() { return gBiomeLayout.propY; }
ARSCITY_EXPORT(biome_layout_z_ptr) float* biome_layout_z_ptr() { return gBiomeLayout.propZ; }
ARSCITY_EXPORT(biome_layout_yaw_ptr) float* biome_layout_yaw_ptr() { return gBiomeLayout.propYaw; }
ARSCITY_EXPORT(biome_layout_scale_ptr) float* biome_layout_scale_ptr() { return gBiomeLayout.propScale; }
ARSCITY_EXPORT(biome_layout_species_ptr) int32_t* biome_layout_species_ptr() { return gBiomeLayout.propSpecies; }

ARSCITY_EXPORT(curtain_wall_build) int32_t curtain_wall_build(
    float width, float depth, int32_t floors, float floorH, float nightLitRatio, int32_t includeBalconies, uint32_t seed
) {
    return gCurtainWall.buildCurtainWallFacade(width, depth, floors, floorH, nightLitRatio, includeBalconies, seed);
}
ARSCITY_EXPORT(curtain_wall_positions_ptr) float* curtain_wall_positions_ptr() { return gCurtainWall.positions; }
ARSCITY_EXPORT(curtain_wall_normals_ptr) float* curtain_wall_normals_ptr() { return gCurtainWall.normals; }
ARSCITY_EXPORT(curtain_wall_uvs_ptr) float* curtain_wall_uvs_ptr() { return gCurtainWall.uvs; }
ARSCITY_EXPORT(curtain_wall_colors_ptr) float* curtain_wall_colors_ptr() { return gCurtainWall.colors; }
ARSCITY_EXPORT(curtain_wall_indices_ptr) uint32_t* curtain_wall_indices_ptr() { return gCurtainWall.indices; }
ARSCITY_EXPORT(curtain_wall_vert_count) int32_t curtain_wall_vert_count() { return gCurtainWall.outVertCount; }
ARSCITY_EXPORT(curtain_wall_index_count) int32_t curtain_wall_index_count() { return gCurtainWall.outIndexCount; }
ARSCITY_EXPORT(curtain_wall_range_start) int32_t curtain_wall_range_start(int32_t r) {
    return (r >= 0 && r < arscity::buildings::CW_SUB_RANGES) ? gCurtainWall.rangeStart[r] : 0;
}
ARSCITY_EXPORT(curtain_wall_range_count) int32_t curtain_wall_range_count(int32_t r) {
    return (r >= 0 && r < arscity::buildings::CW_SUB_RANGES) ? gCurtainWall.rangeCount[r] : 0;
}

// ==================== WAVE 4 PHASE L: WIND, SIGNAL, CROWD, OPTICS, OTTV & WAVE KERNELS ====================

ARSCITY_EXPORT(wind_sway_reset) void wind_sway_reset() { gWindSway.reset(); }
ARSCITY_EXPORT(wind_sway_add_bld) int32_t wind_sway_add_bld(float cx, float cz, float w, float d, float h) {
    return gWindSway.addBuildingObstacle(cx, cz, w, d, h);
}
ARSCITY_EXPORT(wind_sway_add_tree) int32_t wind_sway_add_tree(float x, float z, float h, int32_t species) {
    return gWindSway.addTreeSpecimen(x, z, h, species);
}
ARSCITY_EXPORT(wind_sway_eval) int32_t wind_sway_eval(float timeSec, float baseWindMs, float windDirRad, float gustMult) {
    return gWindSway.evaluateWindField(timeSec, baseWindMs, windDirRad, gustMult);
}
ARSCITY_EXPORT(wind_sway_bend_x_ptr) float* wind_sway_bend_x_ptr() { return gWindSway.outBendX; }
ARSCITY_EXPORT(wind_sway_bend_z_ptr) float* wind_sway_bend_z_ptr() { return gWindSway.outBendZ; }
ARSCITY_EXPORT(wind_sway_mean_speed) float wind_sway_mean_speed() { return gWindSway.outMeanSpeedMs; }
ARSCITY_EXPORT(wind_sway_rustle_db) float wind_sway_rustle_db() { return gWindSway.outRustleDb; }

ARSCITY_EXPORT(sig_phase_reset) void sig_phase_reset() { gSigPhase.reset(); }
ARSCITY_EXPORT(sig_phase_add_junction) int32_t sig_phase_add_junction(float x, float z, float nsDur, float ewDur, float off) {
    return gSigPhase.addJunction(x, z, nsDur, ewDur, off);
}
ARSCITY_EXPORT(sig_phase_set_queues) void sig_phase_set_queues(int32_t idx, int32_t nsQ, int32_t ewQ, int32_t pedQ) {
    gSigPhase.setJunctionQueues(idx, nsQ, ewQ, pedQ);
}
ARSCITY_EXPORT(sig_phase_step) int32_t sig_phase_step(float dtSec, float emergencyMult) {
    return gSigPhase.stepSignals(dtSec, emergencyMult);
}
ARSCITY_EXPORT(sig_phase_state_ptr) int32_t* sig_phase_state_ptr() { return gSigPhase.phaseState; }
ARSCITY_EXPORT(sig_phase_allow_ns_ptr) uint8_t* sig_phase_allow_ns_ptr() { return gSigPhase.allowNsDrive; }
ARSCITY_EXPORT(sig_phase_allow_ew_ptr) uint8_t* sig_phase_allow_ew_ptr() { return gSigPhase.allowEwDrive; }
ARSCITY_EXPORT(sig_phase_allow_ped_ptr) uint8_t* sig_phase_allow_ped_ptr() { return gSigPhase.allowPedWalk; }
ARSCITY_EXPORT(sig_phase_active_ns) int32_t sig_phase_active_ns() { return gSigPhase.outActiveNsGreen; }
ARSCITY_EXPORT(sig_phase_active_ew) int32_t sig_phase_active_ew() { return gSigPhase.outActiveEwGreen; }

ARSCITY_EXPORT(crowd_flow_reset) void crowd_flow_reset() { gCrowdFlow.reset(); }
ARSCITY_EXPORT(crowd_flow_add_obb) int32_t crowd_flow_add_obb(float cx, float cz, float hw, float hd) {
    return gCrowdFlow.addBuildingObstacle(cx, cz, hw, hd);
}
ARSCITY_EXPORT(crowd_flow_add_goal) int32_t crowd_flow_add_goal(float x, float z, float weight) {
    return gCrowdFlow.addPlazaAttractor(x, z, weight);
}
ARSCITY_EXPORT(crowd_flow_add_agent) int32_t crowd_flow_add_agent(float x, float z, float vx, float vz) {
    return gCrowdFlow.addAgentState(x, z, vx, vz);
}
ARSCITY_EXPORT(crowd_flow_solve) int32_t crowd_flow_solve(float worldHalfSize, float relaxIters, float preferredSpeedMs) {
    return gCrowdFlow.solveCrowdFlow(worldHalfSize, relaxIters, preferredSpeedMs);
}
ARSCITY_EXPORT(crowd_flow_steer_x_ptr) float* crowd_flow_steer_x_ptr() { return gCrowdFlow.outSteerX; }
ARSCITY_EXPORT(crowd_flow_steer_z_ptr) float* crowd_flow_steer_z_ptr() { return gCrowdFlow.outSteerZ; }
ARSCITY_EXPORT(crowd_flow_mean_speed) float crowd_flow_mean_speed() { return gCrowdFlow.outMeanFlowSpeed; }

ARSCITY_EXPORT(photo_opt_compute) void photo_opt_compute(
    float focalMm, float fStop, float focusDistM, float vpW, float vpH, float evBias, float vignette
) {
    gPhotoOpt.computePhotoOptics(focalMm, fStop, focusDistM, vpW, vpH, evBias, vignette);
}
ARSCITY_EXPORT(photo_opt_fov_v) float photo_opt_fov_v() { return gPhotoOpt.outFovVerticalDeg; }
ARSCITY_EXPORT(photo_opt_fov_h) float photo_opt_fov_h() { return gPhotoOpt.outFovHorizontalDeg; }
ARSCITY_EXPORT(photo_opt_hyperfocal) float photo_opt_hyperfocal() { return gPhotoOpt.outHyperfocalDistM; }
ARSCITY_EXPORT(photo_opt_near_focus) float photo_opt_near_focus() { return gPhotoOpt.outNearFocusM; }
ARSCITY_EXPORT(photo_opt_far_focus) float photo_opt_far_focus() { return gPhotoOpt.outFarFocusM; }
ARSCITY_EXPORT(photo_opt_exp_scale) float photo_opt_exp_scale() { return gPhotoOpt.outExposureScale; }
ARSCITY_EXPORT(photo_opt_export_w) int32_t photo_opt_export_w() { return gPhotoOpt.outExportW; }
ARSCITY_EXPORT(photo_opt_export_h) int32_t photo_opt_export_h() { return gPhotoOpt.outExportH; }

ARSCITY_EXPORT(ottv_env_reset) void ottv_env_reset() { gOttvEnv.reset(); }
ARSCITY_EXPORT(ottv_env_add_bld) int32_t ottv_env_add_bld(
    float w, float d, int32_t floors, float floorH, float yaw, float wwr, float sc, float uVal
) {
    return gOttvEnv.addEnvelopeBuilding(w, d, floors, floorH, yaw, wwr, sc, uVal);
}
ARSCITY_EXPORT(ottv_env_eval) int32_t ottv_env_eval(float outdoorTempC, float solarPeakWm2) {
    return gOttvEnv.evaluateOttvBatch(outdoorTempC, solarPeakWm2);
}
ARSCITY_EXPORT(ottv_env_out_ottv_ptr) float* ottv_env_out_ottv_ptr() { return gOttvEnv.outOttvWm2; }
ARSCITY_EXPORT(ottv_env_out_rttv_ptr) float* ottv_env_out_rttv_ptr() { return gOttvEnv.outRttvWm2; }
ARSCITY_EXPORT(ottv_env_out_kwh_ptr) float* ottv_env_out_kwh_ptr() { return gOttvEnv.outAnnualHvacKwh; }
ARSCITY_EXPORT(ottv_env_out_compliant_ptr) uint8_t* ottv_env_out_compliant_ptr() { return gOttvEnv.outSniCompliant; }
ARSCITY_EXPORT(ottv_env_mean_ottv) float ottv_env_mean_ottv() { return gOttvEnv.outCityMeanOttv; }

ARSCITY_EXPORT(wave_hydro_reset) void wave_hydro_reset() { gWaveHydro.reset(); }
ARSCITY_EXPORT(wave_hydro_sample_x_ptr) float* wave_hydro_sample_x_ptr() { return gWaveHydro.sampleX; }
ARSCITY_EXPORT(wave_hydro_sample_z_ptr) float* wave_hydro_sample_z_ptr() { return gWaveHydro.sampleZ; }
ARSCITY_EXPORT(wave_hydro_eval) int32_t wave_hydro_eval(
    int32_t count, float timeSec, float windMs, float waveDirRad, float seaLevelY, int32_t useTerrain
) {
    return gWaveHydro.evaluateCoastalWaves(count, timeSec, windMs, waveDirRad, seaLevelY, useTerrain ? &gTerrain : nullptr);
}
ARSCITY_EXPORT(wave_hydro_out_y_ptr) float* wave_hydro_out_y_ptr() { return gWaveHydro.outWaveY; }
ARSCITY_EXPORT(wave_hydro_out_foam_ptr) float* wave_hydro_out_foam_ptr() { return gWaveHydro.outFoamFactor; }
ARSCITY_EXPORT(wave_hydro_max_crest) float wave_hydro_max_crest() { return gWaveHydro.outMaxCrestM; }
ARSCITY_EXPORT(wave_hydro_mean_foam) float wave_hydro_mean_foam() { return gWaveHydro.outMeanFoam; }

// ==================== V14.0 GATE 1: COLLISION, VISIBILITY CULLER & CLIMATE GRID KERNELS ====================

ARSCITY_EXPORT(col_max_bodies) int32_t col_max_bodies() { return arscity::physics::MAX_COLLISION_BODIES; }
ARSCITY_EXPORT(col_max_hits) int32_t col_max_hits() { return arscity::physics::MAX_COLLISION_HITS; }
ARSCITY_EXPORT(col_max_queries) int32_t col_max_queries() { return arscity::physics::MAX_COLLISION_QUERIES; }
ARSCITY_EXPORT(col_reset) void col_reset(float cellSize) { gCollision.reset(cellSize); }
ARSCITY_EXPORT(col_body_count) int32_t col_body_count() { return gCollision.bodyCount; }
ARSCITY_EXPORT(col_add_aabb) int32_t col_add_aabb(
    int32_t userId, uint32_t layerMask,
    float minX, float maxX, float minY, float maxY, float minZ, float maxZ
) {
    return gCollision.addAabb(userId, layerMask, minX, maxX, minY, maxY, minZ, maxZ);
}
ARSCITY_EXPORT(col_add_obb) int32_t col_add_obb(
    int32_t userId, uint32_t layerMask,
    float cx, float cz, float halfW, float halfD, float yaw, float minY, float maxY
) {
    return gCollision.addObb(userId, layerMask, cx, cz, halfW, halfD, yaw, minY, maxY);
}
ARSCITY_EXPORT(col_build_broadphase) int32_t col_build_broadphase(int32_t count, float cellSize) {
    return gCollision.buildBroadphaseFromBuffers(count, cellSize);
}
ARSCITY_EXPORT(col_body_cx_ptr) float* col_body_cx_ptr() { return gCollision.bodyCx; }
ARSCITY_EXPORT(col_body_cz_ptr) float* col_body_cz_ptr() { return gCollision.bodyCz; }
ARSCITY_EXPORT(col_body_hw_ptr) float* col_body_hw_ptr() { return gCollision.bodyHalfW; }
ARSCITY_EXPORT(col_body_hd_ptr) float* col_body_hd_ptr() { return gCollision.bodyHalfD; }
ARSCITY_EXPORT(col_body_yaw_ptr) float* col_body_yaw_ptr() { return gCollision.bodyYaw; }
ARSCITY_EXPORT(col_body_min_y_ptr) float* col_body_min_y_ptr() { return gCollision.bodyMinY; }
ARSCITY_EXPORT(col_body_max_y_ptr) float* col_body_max_y_ptr() { return gCollision.bodyMaxY; }
ARSCITY_EXPORT(col_body_layer_ptr) uint32_t* col_body_layer_ptr() { return gCollision.bodyLayerMask; }
ARSCITY_EXPORT(col_body_user_id_ptr) int32_t* col_body_user_id_ptr() { return gCollision.bodyUserId; }
ARSCITY_EXPORT(col_body_kind_ptr) uint8_t* col_body_kind_ptr() { return gCollision.bodyKind; }

ARSCITY_EXPORT(col_query_aabb) int32_t col_query_aabb(
    float minX, float maxX, float minY, float maxY, float minZ, float maxZ, uint32_t layerMask
) {
    return gCollision.queryAabbBroadphase(minX, maxX, minY, maxY, minZ, maxZ, layerMask);
}
ARSCITY_EXPORT(col_test_obb) int32_t col_test_obb(
    float cx, float cz, float halfW, float halfD, float yaw, float minY, float maxY,
    uint32_t layerMask, int32_t ignoreUserId
) {
    return gCollision.testObbOverlap(cx, cz, halfW, halfD, yaw, minY, maxY, layerMask, ignoreUserId);
}
ARSCITY_EXPORT(col_test_circle) int32_t col_test_circle(
    float cx, float cz, float radius, float minY, float maxY,
    uint32_t layerMask, int32_t ignoreUserId
) {
    return gCollision.testCircleOverlap(cx, cz, radius, minY, maxY, layerMask, ignoreUserId);
}
ARSCITY_EXPORT(col_sweep_obb) int32_t col_sweep_obb(
    float fromX, float fromZ, float toX, float toZ,
    float halfW, float halfD, float yaw, float minY, float maxY,
    uint32_t layerMask, int32_t ignoreUserId, float maxStepM
) {
    return gCollision.sweepObbSegment(
        fromX, fromZ, toX, toZ, halfW, halfD, yaw, minY, maxY, layerMask, ignoreUserId, maxStepM
    );
}
ARSCITY_EXPORT(col_sweep_circle) int32_t col_sweep_circle(
    float fromX, float fromZ, float toX, float toZ,
    float radius, float minY, float maxY,
    uint32_t layerMask, int32_t ignoreUserId, float maxStepM
) {
    return gCollision.sweepCircleSegment(
        fromX, fromZ, toX, toZ, radius, minY, maxY, layerMask, ignoreUserId, maxStepM
    );
}
ARSCITY_EXPORT(col_out_hit_count) int32_t col_out_hit_count() { return gCollision.outHitCount; }
ARSCITY_EXPORT(col_out_hit_indices_ptr) int32_t* col_out_hit_indices_ptr() { return gCollision.outHitIndices; }
ARSCITY_EXPORT(col_out_hit_user_ids_ptr) int32_t* col_out_hit_user_ids_ptr() { return gCollision.outHitUserIds; }
ARSCITY_EXPORT(col_out_collided) int32_t col_out_collided() { return gCollision.outCollided; }
ARSCITY_EXPORT(col_out_hit_body_idx) int32_t col_out_hit_body_idx() { return gCollision.outHitBodyIdx; }
ARSCITY_EXPORT(col_out_hit_user_id) int32_t col_out_hit_user_id() { return gCollision.outHitUserId; }
ARSCITY_EXPORT(col_out_mtv_x) float col_out_mtv_x() { return gCollision.outMtvX; }
ARSCITY_EXPORT(col_out_mtv_z) float col_out_mtv_z() { return gCollision.outMtvZ; }
ARSCITY_EXPORT(col_out_normal_x) float col_out_normal_x() { return gCollision.outNormalX; }
ARSCITY_EXPORT(col_out_normal_z) float col_out_normal_z() { return gCollision.outNormalZ; }
ARSCITY_EXPORT(col_out_penetration) float col_out_penetration() { return gCollision.outPenetration; }
ARSCITY_EXPORT(col_out_sweep_clear) int32_t col_out_sweep_clear() { return gCollision.outSweepClear; }
ARSCITY_EXPORT(col_out_sweep_toi) float col_out_sweep_toi() { return gCollision.outSweepToi; }
ARSCITY_EXPORT(col_out_safe_x) float col_out_safe_x() { return gCollision.outSafeX; }
ARSCITY_EXPORT(col_out_safe_z) float col_out_safe_z() { return gCollision.outSafeZ; }
ARSCITY_EXPORT(col_out_slide_x) float col_out_slide_x() { return gCollision.outSlideX; }
ARSCITY_EXPORT(col_out_slide_z) float col_out_slide_z() { return gCollision.outSlideZ; }

ARSCITY_EXPORT(col_q_from_x_ptr) float* col_q_from_x_ptr() { return gCollision.queryFromX; }
ARSCITY_EXPORT(col_q_from_z_ptr) float* col_q_from_z_ptr() { return gCollision.queryFromZ; }
ARSCITY_EXPORT(col_q_to_x_ptr) float* col_q_to_x_ptr() { return gCollision.queryToX; }
ARSCITY_EXPORT(col_q_to_z_ptr) float* col_q_to_z_ptr() { return gCollision.queryToZ; }
ARSCITY_EXPORT(col_q_hw_ptr) float* col_q_hw_ptr() { return gCollision.queryHalfW; }
ARSCITY_EXPORT(col_q_hd_ptr) float* col_q_hd_ptr() { return gCollision.queryHalfD; }
ARSCITY_EXPORT(col_q_yaw_ptr) float* col_q_yaw_ptr() { return gCollision.queryYaw; }
ARSCITY_EXPORT(col_q_min_y_ptr) float* col_q_min_y_ptr() { return gCollision.queryMinY; }
ARSCITY_EXPORT(col_q_max_y_ptr) float* col_q_max_y_ptr() { return gCollision.queryMaxY; }
ARSCITY_EXPORT(col_q_layer_ptr) uint32_t* col_q_layer_ptr() { return gCollision.queryLayerMask; }
ARSCITY_EXPORT(col_q_ignore_ptr) int32_t* col_q_ignore_ptr() { return gCollision.queryIgnoreUserId; }
ARSCITY_EXPORT(col_batch_sweep_obb) int32_t col_batch_sweep_obb(int32_t count, float maxStepM) {
    return gCollision.batchSweepObb(count, maxStepM);
}
ARSCITY_EXPORT(col_batch_test_circles) int32_t col_batch_test_circles(int32_t count) {
    return gCollision.batchTestCircles(count);
}
ARSCITY_EXPORT(col_out_batch_clear_ptr) uint8_t* col_out_batch_clear_ptr() { return gCollision.outBatchClear; }
ARSCITY_EXPORT(col_out_batch_toi_ptr) float* col_out_batch_toi_ptr() { return gCollision.outBatchToi; }
ARSCITY_EXPORT(col_out_batch_safe_x_ptr) float* col_out_batch_safe_x_ptr() { return gCollision.outBatchSafeX; }
ARSCITY_EXPORT(col_out_batch_safe_z_ptr) float* col_out_batch_safe_z_ptr() { return gCollision.outBatchSafeZ; }
ARSCITY_EXPORT(col_out_batch_slide_x_ptr) float* col_out_batch_slide_x_ptr() { return gCollision.outBatchSlideX; }
ARSCITY_EXPORT(col_out_batch_slide_z_ptr) float* col_out_batch_slide_z_ptr() { return gCollision.outBatchSlideZ; }
ARSCITY_EXPORT(col_out_batch_norm_x_ptr) float* col_out_batch_norm_x_ptr() { return gCollision.outBatchNormalX; }
ARSCITY_EXPORT(col_out_batch_norm_z_ptr) float* col_out_batch_norm_z_ptr() { return gCollision.outBatchNormalZ; }
ARSCITY_EXPORT(col_out_batch_hit_id_ptr) int32_t* col_out_batch_hit_id_ptr() { return gCollision.outBatchHitUserId; }

// VisibilityCullerKernel C ABI
ARSCITY_EXPORT(vis_max_objects) int32_t vis_max_objects() { return arscity::render::MAX_VIS_OBJECTS; }
ARSCITY_EXPORT(vis_reset) void vis_reset(int32_t count) { gVisCuller.reset(count); }
ARSCITY_EXPORT(vis_center_x_ptr) float* vis_center_x_ptr() { return gVisCuller.centerX; }
ARSCITY_EXPORT(vis_center_y_ptr) float* vis_center_y_ptr() { return gVisCuller.centerY; }
ARSCITY_EXPORT(vis_center_z_ptr) float* vis_center_z_ptr() { return gVisCuller.centerZ; }
ARSCITY_EXPORT(vis_radius_ptr) float* vis_radius_ptr() { return gVisCuller.radius; }
ARSCITY_EXPORT(vis_half_ext_x_ptr) float* vis_half_ext_x_ptr() { return gVisCuller.halfExtX; }
ARSCITY_EXPORT(vis_half_ext_y_ptr) float* vis_half_ext_y_ptr() { return gVisCuller.halfExtY; }
ARSCITY_EXPORT(vis_half_ext_z_ptr) float* vis_half_ext_z_ptr() { return gVisCuller.halfExtZ; }
ARSCITY_EXPORT(vis_flags_ptr) uint8_t* vis_flags_ptr() { return gVisCuller.flags; }
ARSCITY_EXPORT(vis_prev_lod_ptr) uint8_t* vis_prev_lod_ptr() { return gVisCuller.prevLodTier; }
ARSCITY_EXPORT(vis_view_proj_ptr) float* vis_view_proj_ptr() { return gVisCuller.viewProjMatrix; }
ARSCITY_EXPORT(vis_planes_ptr) float* vis_planes_ptr() { return gVisCuller.planes; }
ARSCITY_EXPORT(vis_extract_frustum) void vis_extract_frustum() { gVisCuller.extractFrustumPlanes(); }
ARSCITY_EXPORT(vis_set_plane) void vis_set_plane(int32_t planeIdx, float a, float b, float c, float d) {
    gVisCuller.setFrustumPlane(planeIdx, a, b, c, d);
}
ARSCITY_EXPORT(vis_cull_spheres) int32_t vis_cull_spheres(
    int32_t count, float camX, float camY, float camZ,
    float lod0Dist, float lod1Dist, float maxDist, float nearBypassDist, float hysteresisM
) {
    return gVisCuller.cullSpheresBatch(count, camX, camY, camZ, lod0Dist, lod1Dist, maxDist, nearBypassDist, hysteresisM);
}
ARSCITY_EXPORT(vis_cull_aabbs) int32_t vis_cull_aabbs(
    int32_t count, float camX, float camY, float camZ,
    float lod0Dist, float lod1Dist, float maxDist, float nearBypassDist, float hysteresisM
) {
    return gVisCuller.cullAabbsBatch(count, camX, camY, camZ, lod0Dist, lod1Dist, maxDist, nearBypassDist, hysteresisM);
}
ARSCITY_EXPORT(vis_cull_mixed) int32_t vis_cull_mixed(
    int32_t count, float camX, float camY, float camZ,
    float lod0Dist, float lod1Dist, float maxDist, float nearBypassDist, float hysteresisM
) {
    return gVisCuller.cullMixedBatch(count, camX, camY, camZ, lod0Dist, lod1Dist, maxDist, nearBypassDist, hysteresisM);
}
ARSCITY_EXPORT(vis_out_dist_sq_ptr) float* vis_out_dist_sq_ptr() { return gVisCuller.outDistSq; }
ARSCITY_EXPORT(vis_out_visible_mask_ptr) uint8_t* vis_out_visible_mask_ptr() { return gVisCuller.outVisibleMask; }
ARSCITY_EXPORT(vis_out_lod_tier_ptr) uint8_t* vis_out_lod_tier_ptr() { return gVisCuller.outLodTier; }
ARSCITY_EXPORT(vis_out_visible_indices_ptr) int32_t* vis_out_visible_indices_ptr() { return gVisCuller.outVisibleIndices; }
ARSCITY_EXPORT(vis_out_lod0_indices_ptr) int32_t* vis_out_lod0_indices_ptr() { return gVisCuller.outLod0Indices; }
ARSCITY_EXPORT(vis_out_lod1_indices_ptr) int32_t* vis_out_lod1_indices_ptr() { return gVisCuller.outLod1Indices; }
ARSCITY_EXPORT(vis_out_lod2_indices_ptr) int32_t* vis_out_lod2_indices_ptr() { return gVisCuller.outLod2Indices; }
ARSCITY_EXPORT(vis_out_visible_count) int32_t vis_out_visible_count() { return gVisCuller.outVisibleCount; }
ARSCITY_EXPORT(vis_out_frustum_culled_count) int32_t vis_out_frustum_culled_count() { return gVisCuller.outFrustumCulledCount; }
ARSCITY_EXPORT(vis_out_distance_culled_count) int32_t vis_out_distance_culled_count() { return gVisCuller.outDistanceCulledCount; }
ARSCITY_EXPORT(vis_out_lod0_count) int32_t vis_out_lod0_count() { return gVisCuller.outLod0Count; }
ARSCITY_EXPORT(vis_out_lod1_count) int32_t vis_out_lod1_count() { return gVisCuller.outLod1Count; }
ARSCITY_EXPORT(vis_out_lod2_count) int32_t vis_out_lod2_count() { return gVisCuller.outLod2Count; }

// ClimateGridKernel C ABI
ARSCITY_EXPORT(climate_max_dim) int32_t climate_max_dim() { return arscity::simulation::CLIMATE_MAX_DIM; }
ARSCITY_EXPORT(climate_grid_dim) int32_t climate_grid_dim() { return gClimateGrid.gridDim; }
ARSCITY_EXPORT(climate_cell_count) int32_t climate_cell_count() { return gClimateGrid.cellCount; }
ARSCITY_EXPORT(climate_world_size) float climate_world_size() { return gClimateGrid.worldSize; }
ARSCITY_EXPORT(climate_configure) void climate_configure(float worldSizeM, int32_t requestedDim) {
    gClimateGrid.configure(worldSizeM, requestedDim);
}
ARSCITY_EXPORT(climate_sync_ground_from_terrain) void climate_sync_ground_from_terrain() {
    gClimateGrid.syncGroundFromTerrain(&gTerrain);
}
ARSCITY_EXPORT(climate_ground_ptr) float* climate_ground_ptr() { return gClimateGrid.groundY; }
ARSCITY_EXPORT(climate_water_depth_ptr) float* climate_water_depth_ptr() { return gClimateGrid.waterDepth; }
ARSCITY_EXPORT(climate_infil_ptr) float* climate_infil_ptr() { return gClimateGrid.infiltrationRate; }
ARSCITY_EXPORT(climate_drain_ptr) float* climate_drain_ptr() { return gClimateGrid.drainSink; }
ARSCITY_EXPORT(climate_runoff_vx_ptr) float* climate_runoff_vx_ptr() { return gClimateGrid.runoffVelX; }
ARSCITY_EXPORT(climate_runoff_vz_ptr) float* climate_runoff_vz_ptr() { return gClimateGrid.runoffVelZ; }
ARSCITY_EXPORT(climate_flood_rgba64_ptr) float* climate_flood_rgba64_ptr() { return gClimateGrid.outFloodRgba64; }
ARSCITY_EXPORT(climate_reset_flood_hydrology) void climate_reset_flood_hydrology() {
    gClimateGrid.resetFloodHydrology();
}
ARSCITY_EXPORT(climate_apply_lot_kdh) void climate_apply_lot_kdh(
    float cx, float cz, float halfW, float halfL, float kdhRatio
) {
    gClimateGrid.applyLotKdh(cx, cz, halfW, halfL, kdhRatio);
}
ARSCITY_EXPORT(climate_add_drainage_corridor) void climate_add_drainage_corridor(
    float ax, float az, float bx, float bz, float radiusM, float drainRate
) {
    gClimateGrid.addDrainageCorridor(ax, az, bx, bz, radiusM, drainRate);
}
ARSCITY_EXPORT(climate_seed_flood_puddle) void climate_seed_flood_puddle(
    float worldX, float worldZ, float radiusM, float depthM
) {
    gClimateGrid.seedFloodPuddle(worldX, worldZ, radiusM, depthM);
}
ARSCITY_EXPORT(climate_clear_flood_water) void climate_clear_flood_water() {
    gClimateGrid.clearFloodWater();
}
ARSCITY_EXPORT(climate_step_flood) void climate_step_flood(
    float dtSec, float rainfallMmHr, float drainageMultiplier
) {
    gClimateGrid.stepFlood(dtSec, rainfallMmHr, drainageMultiplier);
}
ARSCITY_EXPORT(climate_pack_flood_rgba64) void climate_pack_flood_rgba64() {
    gClimateGrid.packFloodRgba64();
}
ARSCITY_EXPORT(climate_sample_flood_depth) float climate_sample_flood_depth(float worldX, float worldZ) {
    return gClimateGrid.sampleFloodDepthAt(worldX, worldZ);
}
ARSCITY_EXPORT(climate_sample_runoff_speed) float climate_sample_runoff_speed(float worldX, float worldZ) {
    return gClimateGrid.sampleRunoffSpeedAt(worldX, worldZ);
}
ARSCITY_EXPORT(climate_out_max_flood_depth) float climate_out_max_flood_depth() { return gClimateGrid.outMaxFloodDepthM; }
ARSCITY_EXPORT(climate_out_flooded_area) float climate_out_flooded_area() { return gClimateGrid.outFloodedAreaM2; }
ARSCITY_EXPORT(climate_out_flood_volume) float climate_out_flood_volume() { return gClimateGrid.outTotalFloodVolumeM3; }
ARSCITY_EXPORT(climate_out_peak_runoff_speed) float climate_out_peak_runoff_speed() { return gClimateGrid.outPeakRunoffSpeedMs; }
ARSCITY_EXPORT(climate_out_flooded_cells) int32_t climate_out_flooded_cells() { return gClimateGrid.outFloodedCellCount; }

ARSCITY_EXPORT(climate_reset_thermal) void climate_reset_thermal() { gClimateGrid.resetThermalEntities(); }
ARSCITY_EXPORT(climate_add_thermal_building) int32_t climate_add_thermal_building(float x, float z, int32_t floors) {
    return gClimateGrid.addThermalBuilding(x, z, floors);
}
ARSCITY_EXPORT(climate_add_thermal_tree) int32_t climate_add_thermal_tree(float x, float z) {
    return gClimateGrid.addThermalTree(x, z);
}
ARSCITY_EXPORT(climate_add_thermal_river_pt) int32_t climate_add_thermal_river_pt(float x, float z) {
    return gClimateGrid.addThermalRiverPoint(x, z);
}
ARSCITY_EXPORT(climate_solve_thermal_grid) int32_t climate_solve_thermal_grid(
    float baselineTempC, float tempPerFloor, float coolPerTree, float coolPerRiver,
    float bldRad, float treeRad, float riverRad,
    float windX, float windZ, int32_t diffusionSteps, int32_t coupleFloodCooling
) {
    return gClimateGrid.solveThermalGrid(
        baselineTempC, tempPerFloor, coolPerTree, coolPerRiver,
        bldRad, treeRad, riverRad, windX, windZ, diffusionSteps, coupleFloodCooling
    );
}
ARSCITY_EXPORT(climate_thermal_temp_ptr) float* climate_thermal_temp_ptr() { return gClimateGrid.thermalTempC; }
ARSCITY_EXPORT(climate_thermal_grass_hex_ptr) uint32_t* climate_thermal_grass_hex_ptr() { return gClimateGrid.thermalGrassHex; }
ARSCITY_EXPORT(climate_sample_thermal_temp) float climate_sample_thermal_temp(float worldX, float worldZ) {
    return gClimateGrid.sampleThermalTempAt(worldX, worldZ);
}
ARSCITY_EXPORT(climate_query_x_ptr) float* climate_query_x_ptr() { return gClimateGrid.queryX; }
ARSCITY_EXPORT(climate_query_z_ptr) float* climate_query_z_ptr() { return gClimateGrid.queryZ; }
ARSCITY_EXPORT(climate_eval_thermal_queries) int32_t climate_eval_thermal_queries(
    int32_t queryCount, float baselineTempC, float tempPerFloor, float coolPerTree, float coolPerRiver,
    float bldRad, float treeRad, float riverRad
) {
    return gClimateGrid.evaluateThermalQueries(
        queryCount, baselineTempC, tempPerFloor, coolPerTree, coolPerRiver,
        bldRad, treeRad, riverRad
    );
}
ARSCITY_EXPORT(climate_out_query_temp_ptr) float* climate_out_query_temp_ptr() { return gClimateGrid.outQueryTempC; }
ARSCITY_EXPORT(climate_out_query_grass_ptr) uint32_t* climate_out_query_grass_ptr() { return gClimateGrid.outQueryGrassHex; }
ARSCITY_EXPORT(climate_out_mean_temp) float climate_out_mean_temp() { return gClimateGrid.outMeanTempC; }
ARSCITY_EXPORT(climate_out_min_temp) float climate_out_min_temp() { return gClimateGrid.outMinTempC; }
ARSCITY_EXPORT(climate_out_max_temp) float climate_out_max_temp() { return gClimateGrid.outMaxTempC; }
ARSCITY_EXPORT(climate_out_hotspot_cells) int32_t climate_out_hotspot_cells() { return gClimateGrid.outHotspotCellCount; }
ARSCITY_EXPORT(climate_out_cool_cells) int32_t climate_out_cool_cells() { return gClimateGrid.outCoolCellCount; }

} // extern "C"
