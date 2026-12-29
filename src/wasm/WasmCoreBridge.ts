/**
 * WasmCoreBridge (Arscity v5.4 — C++20 / WASM SIMD128 Zero-Copy Bridge)
 *
 * Loads `public/wasm/arscity_core.wasm` (pure C++20 SIMD128 standalone binary, 0 external imports, 9 kernels)
 * in both Browser (Vite) and Node (Vitest), providing isolated zero-copy `WasmCoreInstance`
 * arenas (`Terrain`, `Traffic`, `Pedestrian`, `PbrTexture`, `UrbanAnalysis`, `ZoningGeometry`,
 * `RoadGeometry`, `PhysicsLod`, `SubdivisionAesthetic`) with automatic graceful
 * fallback to TypeScript whenever WASM is not yet initialized.
 */

export interface ArscityWasmExports {
  memory: WebAssembly.Memory;
  __wasm_call_ctors?: () => void;

  // Metadata
  arscity_core_version(): number;
  arscity_has_simd128(): number;
  arscity_max_vehicles(): number;
  arscity_max_pedestrians(): number;
  arscity_max_terrain_segments(): number;

  // Terrain Kernel
  terrain_configure(worldSize: number, segments: number): void;
  terrain_clear_lakes(): void;
  terrain_add_lake(x: number, z: number, radius: number, waterLevelY: number): number;
  terrain_heights_ptr(): number;
  terrain_normals_ptr(): number;
  terrain_colors_ptr(): number;
  terrain_vert_count(): number;
  terrain_get_height_at(x: number, z: number): number;
  terrain_compute_normals(): void;
  terrain_update_biome_colors(isCoastalPreset: number): void;
  terrain_apply_sculpt_brush(
    mode: number,
    centerX: number,
    centerZ: number,
    radius: number,
    strength: number,
    targetHeight: number
  ): void;
  terrain_expand_bounds_bilinear(
    oldSize: number,
    oldSegments: number,
    newSize: number,
    newSegments: number,
    presetMode: number,
    centerBefore: number
  ): void;
  terrain_clear_road_bed_mask(): void;
  terrain_set_road_design_entry(idx: number, designY: number, isBed: number): void;
  terrain_road_design_y_ptr(): number;
  terrain_has_road_design_ptr(): number;
  terrain_road_bed_mask_ptr(): number;
  terrain_reset_road_grade_segs(): void;
  terrain_add_road_grade_seg(ax: number, az: number, ay: number, bx: number, bz: number, by: number): number;
  terrain_grade_road_corridor(halfWidth: number, shoulderWidth: number): number;
  terrain_grade_circular_pad(
    cx: number,
    cz: number,
    targetY: number,
    flatRadius: number,
    blendWidth: number,
    recessBed: number
  ): number;
  terrain_reset_protected_circles(): void;
  terrain_add_protected_circle(x: number, z: number, innerR: number, outerR: number, y: number): number;
  terrain_apply_geographic_preset(presetMode: number): void;
  terrain_heal_reset(): void;
  terrain_heal_add_road_seg(ax: number, az: number, bx: number, bz: number, corridorR: number): number;
  terrain_heal_add_river_seg(ax: number, az: number, bx: number, bz: number): number;
  terrain_heal_add_lake(x: number, z: number, radius: number): number;
  terrain_heal_legacy_roadbeds(): number;

  // Traffic Kernel
  traffic_reset(): void;
  traffic_add_node(id: number, x: number, y: number, z: number): number;
  traffic_add_edge(
    id: number,
    startNodeIdx: number,
    endNodeIdx: number,
    roadTypeCode: number,
    width: number,
    length: number,
    p0x: number, p0y: number, p0z: number,
    p1x: number, p1y: number, p1z: number,
    p2x: number, p2y: number, p2z: number,
    p3x: number, p3y: number, p3z: number
  ): number;
  traffic_set_node_elevation?(nodeIdx: number, elevationOffset: number, isRoundabout: number): void;
  traffic_set_edge_elevation?(edgeIdx: number, startElevationOffset: number, endElevationOffset: number): void;
  traffic_rebuild_agents(targetCount: number, useTerrain: number): number;
  traffic_step(dt: number, useTerrain: number, buildBeams: number): void;
  traffic_write_matrices(buildBeams: number): void;
  traffic_agent_count(): number;
  traffic_archetype_count(archetypeIdx: number): number;
  traffic_body_matrices_ptr(archetypeIdx: number): number;
  traffic_body_colors_ptr(archetypeIdx: number): number;
  traffic_shadow_matrices_ptr(): number;
  traffic_beam_matrices_ptr(): number;
  traffic_pos_x_ptr(): number;
  traffic_pos_y_ptr(): number;
  traffic_pos_z_ptr(): number;
  traffic_pitch_ptr(): number;
  traffic_dir_ptr(): number;
  traffic_kind_ptr(): number;
  traffic_set_time_of_day(hour: number): void;
  traffic_set_signals_enabled(enabled: number): void;
  traffic_set_signal_clock?(clockSec: number): void;
  traffic_set_signal_timing?(greenSec: number, yellowSec: number): void;
  traffic_set_node_signal_phase?(nodeIdx: number, phase: number): void;
  traffic_clear_signal_overrides?(): void;
  traffic_yielding_signal_count?(): number;
  traffic_signal_yellow_sec?(): number;
  traffic_signal_clock(): number;
  traffic_node_signal_ptr(): number;
  traffic_remove_agent(idx: number, buildBeams: number): number;
  traffic_yaw_ptr(): number;
  traffic_color_idx_ptr(): number;
  traffic_id_ptr(): number;
  traffic_set_player_obstacle(active: number, x: number, y: number, z: number): void;
  traffic_set_player_obstacle_ex?(
    active: number,
    x: number, y: number, z: number,
    fwdX: number, fwdZ: number,
    speed: number,
    halfLen: number, halfWid: number
  ): void;
  traffic_set_wetness?(wetness: number): void;
  traffic_clear_pedestrian_yields?(): void;
  traffic_add_pedestrian_yield?(x: number, z: number): void;
  traffic_transforms_ptr?(): number;
  traffic_transform_stride?(): number;
  traffic_lean_ptr?(): number;
  traffic_flags_ptr?(): number;
  traffic_edge_idx_ptr?(): number;

  // Pedestrian Kernel
  pedestrian_reset(): void;
  pedestrian_add_walkable_edge(
    isPedestrianOnly: number,
    width: number,
    sidewalkWidth: number,
    curbHeight: number,
    length: number,
    p0x: number, p0y: number, p0z: number,
    p1x: number, p1y: number, p1z: number,
    p2x: number, p2y: number, p2z: number,
    p3x: number, p3y: number, p3z: number
  ): number;
  pedestrian_add_exclusion_segment(ax: number, az: number, bx: number, bz: number, halfWidth: number): void;
  pedestrian_add_exclusion_node(x: number, z: number, maxHalfWidth: number): void;
  pedestrian_add_building_obb(x: number, z: number, rotationY: number, width: number, length: number): void;
  pedestrian_add_plaza(
    ox: number, oy: number, oz: number,
    axX: number, axZ: number,
    azX: number, azZ: number,
    spanX: number, spanZ: number,
    rotationY: number
  ): void;
  pedestrian_rebuild_agents(targetCount: number, useTerrain: number, umbrellasActive: number): number;
  pedestrian_step(dt: number, useTerrain: number, umbrellasActive: number): void;
  pedestrian_write_matrices(umbrellasActive: number): void;
  pedestrian_agent_count(): number;
  pedestrian_umbrella_count(): number;
  pedestrian_is_on_road(x: number, z: number): number;
  pedestrian_min_asphalt_margin(x: number, z: number): number;
  pedestrian_torso_matrices_ptr(): number;
  pedestrian_left_thigh_matrices_ptr(): number;
  pedestrian_left_calf_matrices_ptr(): number;
  pedestrian_right_thigh_matrices_ptr(): number;
  pedestrian_right_calf_matrices_ptr(): number;
  pedestrian_left_arm_matrices_ptr(): number;
  pedestrian_right_arm_matrices_ptr(): number;
  pedestrian_umbrella_matrices_ptr(): number;
  pedestrian_shirt_colors_ptr(): number;
  pedestrian_pants_colors_ptr(): number;
  pedestrian_umbrella_colors_ptr(): number;
  pedestrian_pos_x_ptr(): number;
  pedestrian_pos_y_ptr(): number;
  pedestrian_pos_z_ptr(): number;
  pedestrian_cur_speed_ptr(): number;
  pedestrian_set_time_of_day(hour: number): void;
  pedestrian_set_signal_clock(clockSec: number): void;
  pedestrian_gathering_ptr(): number;
  pedestrian_zone_kind_ptr?(): number;
  pedestrian_yaw_ptr?(): number;
  pedestrian_waiting_signal_ptr?(): number;

  // V6: Flood Simulation Kernel
  flood_grid_dim(): number;
  flood_configure(worldSizeM: number): void;
  flood_sync_ground_from_terrain(): void;
  flood_reset_hydrology(): void;
  flood_apply_lot_kdh(cx: number, cz: number, halfW: number, halfL: number, kdhRatio: number): void;
  flood_add_drainage_corridor(ax: number, az: number, bx: number, bz: number, radiusM: number, drainRate: number): void;
  flood_clear_water(): void;
  flood_step(dtSec: number, rainfallMmHr: number, drainageMultiplier: number): void;
  flood_depth_at(worldX: number, worldZ: number): number;
  flood_depths_ptr(): number;
  flood_ground_ptr(): number;
  flood_out_max_depth(): number;
  flood_out_flooded_area(): number;
  flood_out_volume(): number;
  flood_out_cell_count(): number;

  // Phase 2: PBR Texture Synthesis Kernel
  pbr_max_dim(): number;
  pbr_height_in_ptr(): number;
  pbr_height_smoothed_ptr(): number;
  pbr_normal_rgba_ptr(): number;
  pbr_ao_rgba_ptr(): number;
  pbr_rough_rgba_ptr(): number;
  pbr_height_rgba_ptr(): number;
  pbr_synthesize_maps(w: number, h: number, normalStrength: number, blurPasses: number, inputIs255Range: number): void;

  // Phase 2: Urban Physics Analysis Kernel
  analysis_reset(): void;
  analysis_add_building(
    x: number, z: number,
    width: number, length: number,
    rotationY: number,
    heightM: number,
    totalFloorArea: number,
    roofOverhang: number,
    gsbFrontM: number,
    commercialEmissionDba: number,
    doorOpenRatio: number,
    riverCoolingBonusC: number,
    hasCrossVent: number,
    isCommercial: number,
    isJogloOrHall: number
  ): number;
  analysis_add_road(midX: number, midZ: number, width: number, baseEmissionDba: number): number;
  analysis_add_tree(x: number, z: number, specificCoolingC: number, denseAcousticDba: number, isShadeTree: number): number;
  analysis_add_lot(x: number, z: number, kdhPercent: number, kdbPercent: number): number;
  analysis_detect_inundations(halfSize: number, step: number, weightedC: number): number;
  analysis_inun_x_ptr(): number;
  analysis_inun_y_ptr(): number;
  analysis_inun_z_ptr(): number;
  analysis_inun_depth_ptr(): number;
  analysis_inun_risk_ptr(): number;
  analysis_evaluate_acoustics(): void;
  analysis_ac_road_ptr(): number;
  analysis_ac_activity_ptr(): number;
  analysis_ac_gsb_ptr(): number;
  analysis_ac_tree_ptr(): number;
  analysis_ac_outdoor_ptr(): number;
  analysis_ac_damping_ptr(): number;
  analysis_ac_indoor_ptr(): number;
  analysis_ac_status_ptr(): number;
  analysis_ac_dilemma_ptr(): number;
  analysis_evaluate_thermal(outdoorBaselineTempC: number): void;
  analysis_th_indoor_ptr(): number;
  analysis_th_cool_ptr(): number;
  analysis_th_heat_ptr(): number;
  analysis_th_runoff_ptr(): number;
  analysis_th_water_aid_ptr(): number;
  analysis_th_ac_kw_ptr(): number;
  analysis_th_ac_cost_ptr(): number;
  analysis_th_vent_score_ptr(): number;
  analysis_th_shade_ptr(): number;
  analysis_evaluate_solar(
    sunDirX: number,
    sunDirY: number,
    sunDirZ: number,
    sunAltitudeRad: number,
    sunIntensity: number,
    isDaylight: number
  ): void;
  analysis_sol_north_ptr(): number;
  analysis_sol_south_ptr(): number;
  analysis_sol_east_ptr(): number;
  analysis_sol_west_ptr(): number;
  analysis_sol_comfort_ptr(): number;
  analysis_sol_shadow_ptr(): number;

  // Phase 2: Spatial Zoning Geometry Kernel
  zoning_reset(): void;
  zoning_add_existing_obb(cx: number, cz: number, width: number, length: number, rotationY: number, padMargin: number): number;
  zoning_add_road_seg(ax: number, az: number, bx: number, bz: number, halfWidth: number): void;
  zoning_clear_candidates(): void;
  zoning_add_candidate_obb(cx: number, cz: number, width: number, length: number, rotationY: number, gsbMargin: number): number;
  zoning_check_candidates_batch(): number;
  zoning_candidate_flags_ptr(): number;
  zoning_poly_verts_ptr(): number;
  zoning_compute_poly_area_centroid(vertCount: number): void;
  zoning_poly_area(): number;
  zoning_poly_centroid_x(): number;
  zoning_poly_centroid_z(): number;
  zoning_point_in_poly(px: number, pz: number, vertCount: number): number;
  zoning_clear_lots(): void;
  zoning_add_lot_input(
    lotAreaM2: number,
    footprintAreaM2: number,
    totalFloorAreaM2: number,
    greenAreaM2: number,
    maxKdbRatio: number,
    maxKlb: number,
    minKdhRatio: number
  ): number;
  zoning_evaluate_lots_batch(): number;
  zoning_lot_kdb_ptr(): number;
  zoning_lot_klb_ptr(): number;
  zoning_lot_kdh_ptr(): number;
  zoning_lot_violation_ptr(): number;
  zoning_spatial_reset(): void;
  zoning_spatial_lot_verts_ptr(): number;
  zoning_spatial_bld_verts_ptr(): number;
  zoning_spatial_add_lot(
    vertOffset: number,
    vertCount: number,
    frontIdx: number,
    rearIdx: number,
    side0Idx: number,
    side1Idx: number,
    isParking: number
  ): number;
  zoning_spatial_add_bld(
    vertOffset: number,
    vertCount: number,
    cx: number,
    cz: number,
    groundArea: number,
    totalFloorArea: number,
    floorCount: number
  ): number;
  zoning_spatial_evaluate_batch(): number;
  zoning_spatial_match_bld_ptr(): number;
  zoning_spatial_match_oob_ptr(): number;
  zoning_spatial_lot_offset_ptr(): number;
  zoning_spatial_lot_count_ptr(): number;
  zoning_spatial_lot_ground_ptr(): number;
  zoning_spatial_lot_floor_ptr(): number;
  zoning_spatial_lot_max_floors_ptr(): number;
  zoning_spatial_lot_gsb_front_ptr(): number;
  zoning_spatial_lot_gsb_side_ptr(): number;
  zoning_spatial_lot_gsb_rear_ptr(): number;

  // Phase 3: Road Geometry & Bridge Ramp Kernel
  road_max_samples(): number;
  road_raw_ground_y_ptr(): number;
  road_distances_ptr(): number;
  road_effective_ground_y_ptr(): number;
  road_is_bridge_ptr(): number;
  road_is_abutment_ptr(): number;
  road_ramp_blend_ptr(): number;
  road_base_y_ptr(): number;
  road_ribbon_positions_ptr(): number;
  road_ribbon_uvs_ptr(): number;
  road_center_x_ptr(): number;
  road_center_z_ptr(): number;
  road_tan_x_ptr(): number;
  road_tan_z_ptr(): number;
  road_norm_x_ptr(): number;
  road_norm_z_ptr(): number;
  road_total_arc_len(): number;
  road_compute_bridge_ramp_profile(count: number, abutmentRampLengthM: number): number;
  road_tessellate_carriageway_ribbon(
    useTerrain: number,
    p0x: number, p0z: number,
    p1x: number, p1z: number,
    p2x: number, p2z: number,
    p3x: number, p3z: number,
    roadWidth: number,
    requestedSegments: number,
    abutmentRampLengthM: number,
    hasStartJunction: number,
    startJunctionY: number,
    hasEndJunction: number,
    endJunctionY: number
  ): number;

  // Phase 3: Physics Collision & Batch Spatial LOD Kernel
  phys_reset_colliders(cellSize: number): void;
  phys_add_furniture_collider(
    itemId: number,
    floorIndex: number,
    localX: number,
    localZ: number,
    baseY: number,
    height: number,
    width: number,
    depth: number,
    rotationY: number
  ): number;
  phys_test_furniture_move_local(
    curLocalX: number,
    curLocalZ: number,
    nextLocalX: number,
    nextLocalZ: number,
    playerFeetLocalY: number,
    currentFloor: number,
    ignoredItemId: number,
    playerRadius: number
  ): number;
  phys_resolve_furniture_slide_world(
    bldXWorld: number,
    bldZWorld: number,
    bldRotY: number,
    curWorldX: number,
    curWorldZ: number,
    dx: number,
    dz: number,
    playerFeetLocalY: number,
    currentFloor: number,
    ignoredItemId: number,
    playerRadius: number
  ): number;
  phys_slide_dx(): number;
  phys_slide_dz(): number;
  lod_reset_buildings(): void;
  lod_add_building(
    x: number,
    z: number,
    width: number,
    length: number,
    rotationY: number,
    prevZone: number,
    flags: number
  ): number;
  lod_evaluate_batch(
    camX: number,
    camZ: number,
    isFirstPerson: number,
    hasIndoorHost: number,
    isXRayActive: number
  ): void;
  lod_out_dist_ptr(): number;
  lod_out_zone_ptr(): number;
  lod_out_vis_flags_ptr(): number;
  lod_out_count_z0(): number;
  lod_out_count_z1(): number;
  lod_out_count_z2(): number;

  // Phase 3: District Parcel Subdivision & Street Corridor A1-A10 Kernel
  subdiv_generate_district_parcels(
    originX: number,
    originZ: number,
    blockWidthM: number,
    blockDepthM: number,
    rotationY: number,
    topologyType: number,
    lotWidthM: number,
    lotDepthM: number,
    roadWidthM: number,
    baseGsbM: number,
    baseFloors: number,
    maxFloors: number,
    zoneCode: number,
    seed: number
  ): number;
  subdiv_parcel_count(): number;
  subdiv_cx_ptr(): number;
  subdiv_cz_ptr(): number;
  subdiv_width_ptr(): number;
  subdiv_depth_ptr(): number;
  subdiv_rot_ptr(): number;
  subdiv_gsb_ptr(): number;
  subdiv_area_ptr(): number;
  subdiv_floors_ptr(): number;
  subdiv_zone_ptr(): number;
  aesthetic_reset_corridors(): void;
  aesthetic_add_corridor(
    avgHeightM: number,
    streetWidthM: number,
    hasTrees: number,
    zoneType: number,
    buildingFrontageM: number,
    lotFrontageM: number,
    identicalCount: number,
    areIdentical: number
  ): number;
  aesthetic_append_row_floor(corridorIdx: number, floors: number): number;
  aesthetic_append_setback(corridorIdx: number, setbackM: number): number;
  aesthetic_evaluate_corridors_batch(): number;
  aesthetic_out_hw_ptr(): number;
  aesthetic_out_status_ptr(): number;
  aesthetic_out_wall_ptr(): number;
  aesthetic_out_height_score_ptr(): number;
  aesthetic_out_setback_score_ptr(): number;
  aesthetic_out_overall_ptr(): number;
  aesthetic_out_warn_mask_ptr(): number;

  // Stage 2: BiomeFloraKernel
  flora_reset(): void;
  flora_add_road_seg(ax: number, az: number, bx: number, bz: number, exclRadius: number): number;
  flora_add_road_circle(x: number, z: number, radius: number): number;
  flora_add_building(x: number, z: number, width: number, length: number, rotationY: number): number;
  flora_add_lot(x: number, z: number, width: number, length: number, rotationY: number): number;
  flora_add_river_seg(ax: number, az: number, bx: number, bz: number, halfWidth: number): number;
  flora_add_existing_tree(x: number, z: number): number;
  flora_populate_region(minX: number, maxX: number, minZ: number, maxZ: number): number;
  flora_out_x_ptr(): number;
  flora_out_y_ptr(): number;
  flora_out_z_ptr(): number;
  flora_out_rot_y_ptr(): number;
  flora_out_scale_ptr(): number;
  flora_out_species_ptr(): number;
  flora_out_palms_count(): number;
  flora_out_lowland_count(): number;
  flora_out_pines_count(): number;

  // Stage 3: RoadSpatialKernel
  road_spatial_reset(): void;
  road_spatial_add_cubic_edge(
    p0x: number, p0z: number,
    p1x: number, p1z: number,
    p2x: number, p2z: number,
    p3x: number, p3z: number,
    edgeLength: number,
    asphaltHalfW: number,
    corridorHalfW: number
  ): number;
  road_spatial_add_linear_edge(
    ax: number, az: number,
    bx: number, bz: number,
    asphaltHalfW: number,
    corridorHalfW: number
  ): number;
  road_spatial_query_nearest(
    px: number,
    pz: number,
    excludeEdgeSlot: number,
    maxDist: number
  ): number;
  road_spatial_out_dist(): number;
  road_spatial_out_proj_x(): number;
  road_spatial_out_proj_z(): number;
  road_spatial_out_norm_x(): number;
  road_spatial_out_norm_z(): number;
  road_spatial_out_tan_x(): number;
  road_spatial_out_tan_z(): number;
  road_spatial_out_t(): number;
  road_spatial_out_angle(): number;
  road_spatial_out_asphalt_hw(): number;
  road_spatial_out_corridor_hw(): number;

  // Stage 3: MeshBufferKernel
  mesh_max_verts(): number;
  mesh_positions_ptr(): number;
  mesh_normals_ptr(): number;
  mesh_colors_ptr(): number;
  mesh_mat16_ptr(): number;
  mesh_apply_contact_ao(
    vertCount: number,
    minY: number,
    fadeH: number,
    baseAO: number,
    hasTopBand: number,
    topY: number,
    topFadeH: number
  ): void;
  mesh_transform_pos_norm(vertCount: number, hasNormals: number): void;
  mesh_max_indices(): number;
  mesh_indices_ptr(): number;
  mesh_compute_vertex_normals(vertCount: number, indexCount: number): void;

  // Phase 1 C++ 15% Expansion: BuildingGeometryKernel & FacadeTectonicKernel
  bld_positions_ptr(): number;
  bld_normals_ptr(): number;
  bld_uvs_ptr(): number;
  bld_colors_ptr(): number;
  bld_indices_ptr(): number;
  bld_vert_count(): number;
  bld_index_count(): number;
  bld_range_start(r: number): number;
  bld_range_count(r: number): number;
  bld_reset_openings(): void;
  bld_add_opening(posRatio: number, width: number, sillH: number, height: number, isWindow: number): number;
  bld_reset_box_batch(): void;
  bld_add_box_batch(
    w: number, h: number, d: number,
    cx: number, cy: number, cz: number,
    rx: number, ry: number, rz: number,
    uvScale: number, rangeIdx: number,
    applyAO: number, aoMinY: number, aoFadeH: number, aoDarkening: number
  ): number;
  bld_build_box_batch(count: number): number;
  bld_build_subquad_wall(length: number, baseY: number, height: number, thickness: number, openingCount: number): number;
  bld_build_frustum_tier(bw: number, bl: number, tw: number, tl: number, y0: number, h: number, includeUnderside: number, aoDarkening: number): number;
  bld_build_roof_typology(roofTypeCode: number, rw: number, rl: number, baseY: number, roofH: number, teethCount: number, aoDarkening: number): number;

  facade_positions_ptr(): number;
  facade_normals_ptr(): number;
  facade_uvs_ptr(): number;
  facade_colors_ptr(): number;
  facade_indices_ptr(): number;
  facade_poly_x_ptr(): number;
  facade_poly_z_ptr(): number;
  facade_vert_count(): number;
  facade_index_count(): number;
  facade_range_start(r: number): number;
  facade_range_count(r: number): number;
  facade_extrude_polygon(vertCount: number, baseY: number, height: number, uvScale: number, applyContactAO: number, aoDarkening: number): number;
  facade_build_fenestration(
    wallW: number, baseY: number, floorCount: number, floorH: number,
    winW: number, winH: number, sillH: number, baySpacing: number,
    wallHalfDepth: number, recessDepth: number
  ): number;
  facade_build_louvers(wallW: number, baseY: number, totalH: number, spacing: number, bladeW: number, bladeD: number, offsetZ: number): number;
  facade_build_balcony(width: number, depth: number, baseY: number, railH: number, postSpacing: number): number;
  facade_build_column_grid(width: number, length: number, baseY: number, height: number, colSize: number, nx: number, nz: number): number;

  // Phase 2 C++ 15% Expansion: IntersectionGeometryKernel & TransitGraphKernel
  junc_positions_ptr(): number;
  junc_normals_ptr(): number;
  junc_uvs_ptr(): number;
  junc_indices_ptr(): number;
  junc_vert_count(): number;
  junc_index_count(): number;
  junc_range_start(r: number): number;
  junc_range_count(r: number): number;
  junc_reset_arms(): void;
  junc_add_arm(dirX: number, dirZ: number, width: number, angle: number): number;
  junc_build_deck(cx: number, cz: number, asphaltY: number): number;
  junc_set_deck_y(asphaltY: number): void;
  junc_build_culdesac(
    cx: number, cz: number, asphaltY: number,
    roadDirX: number, roadDirZ: number,
    roadWidth: number, asphaltRadius: number, outerRadius: number,
    sidewalkStep: number, arcSegs: number, useTerrain: number
  ): number;
  junc_build_crosswalks(cx: number, cz: number, stripeY: number, radiusOffset: number, stripeWidth: number, stripeLen: number): number;

  transit_reset(): void;
  transit_add_node(x: number, y: number, z: number): number;
  transit_add_edge(nodeA: number, nodeB: number, lengthM: number, isPedestrian: number): number;
  transit_add_building(x: number, z: number, isResidential: number): number;
  transit_find_astar(startIdx: number, goalIdx: number, excludePedestrian: number): number;
  transit_out_path_ptr(): number;
  transit_out_path_len(): number;
  transit_out_path_length_m(): number;
  transit_source_nodes_ptr(): number;
  transit_compute_multi_dijkstra(sourceCount: number, excludePedestrian: number): number;
  transit_out_node_dist_ptr(): number;
  transit_build_brt_and_walkability(useTerrain: number, maxStops: number, coverageRadiusM: number): number;
  transit_stop_x_ptr(): number;
  transit_stop_y_ptr(): number;
  transit_stop_z_ptr(): number;
  transit_stop_yaw_ptr(): number;
  transit_out_bld_covered_ptr(): number;
  transit_out_stop_count(): number;
  transit_out_route_length_m(): number;
  transit_out_coverage_pct(): number;
  transit_out_walkability_score(): number;
  transit_out_avg_distance_m(): number;

  // Phase 3 C++ 15% Expansion: FloraGeometryKernel & AgentMeshKernel
  flora_geo_build_coconut_palm(scaleRadius: number): number;
  flora_geo_build_highland_pine(scaleRadius: number, extendSlopeRoot: number): number;
  flora_geo_build_tropical_shade(scaleRadius: number, totalHeight: number, variantId: number): number;
  flora_geo_positions_ptr(): number;
  flora_geo_normals_ptr(): number;
  flora_geo_uvs_ptr(): number;
  flora_geo_colors_ptr(): number;
  flora_geo_tint_ptr(): number;
  flora_geo_indices_ptr(): number;
  flora_geo_vert_count(): number;
  flora_geo_index_count(): number;
  flora_geo_range_start(r: number): number;
  flora_geo_range_count(r: number): number;

  agent_mesh_build_vehicle_part(archetypeId: number, partId: number): number;
  agent_mesh_build_pedestrian_part(partId: number): number;
  agent_mesh_positions_ptr(): number;
  agent_mesh_normals_ptr(): number;
  agent_mesh_uvs_ptr(): number;
  agent_mesh_colors_ptr(): number;
  agent_mesh_tint_ptr(): number;
  agent_mesh_indices_ptr(): number;
  agent_mesh_vert_count(): number;
  agent_mesh_index_count(): number;

  // Wave 2 Phase A: InteriorGeometryKernel, FurnitureMeshKernel & TectonicComponentKernel
  int_geo_build_room_shell(width: number, depth: number, floorY: number, height: number, wallInset: number, slabThick: number, includeCoveCeiling: number): number;
  int_geo_build_partition_wall(length: number, baseY: number, height: number, thickness: number, doorCenterRatio: number, doorW: number, doorH: number): number;
  int_geo_build_staircase(flightW: number, runLen: number, riseH: number, baseY: number, stepCount: number, isLShaped: number): number;
  int_geo_build_slat_divider(width: number, height: number, baseY: number, slatCount: number, slatW: number, slatD: number): number;
  int_geo_positions_ptr(): number;
  int_geo_normals_ptr(): number;
  int_geo_uvs_ptr(): number;
  int_geo_colors_ptr(): number;
  int_geo_indices_ptr(): number;
  int_geo_vert_count(): number;
  int_geo_index_count(): number;
  int_geo_range_start(r: number): number;
  int_geo_range_count(r: number): number;

  furn_geo_build_archetype(archetypeId: number, w: number, d: number, h: number): number;
  furn_geo_positions_ptr(): number;
  furn_geo_normals_ptr(): number;
  furn_geo_uvs_ptr(): number;
  furn_geo_colors_ptr(): number;
  furn_geo_indices_ptr(): number;
  furn_geo_vert_count(): number;
  furn_geo_index_count(): number;
  furn_geo_range_start(r: number): number;
  furn_geo_range_count(r: number): number;

  tect_geo_build_roster(width: number, height: number, depth: number, cols: number, rows: number, patternType: number): number;
  tect_geo_build_brise_soleil(width: number, projDepth: number, baseY: number, bladeCount: number, bladeAngleRad: number): number;
  tect_geo_build_plinth_steps(width: number, depth: number, plinthH: number, stepWidth: number, stepCount: number): number;
  tect_geo_build_walkway(width: number, length: number, slabH: number, paverPitch: number): number;
  tect_geo_build_truss_mustaka(spanW: number, roofH: number, baseY: number, trussCount: number): number;
  tect_geo_positions_ptr(): number;
  tect_geo_normals_ptr(): number;
  tect_geo_uvs_ptr(): number;
  tect_geo_colors_ptr(): number;
  tect_geo_indices_ptr(): number;
  tect_geo_vert_count(): number;
  tect_geo_index_count(): number;
  tect_geo_range_start(r: number): number;
  tect_geo_range_count(r: number): number;

  // Wave 2 Phase B: HydrologyMeshKernel, StreetscapePropKernel & SpatialCullingBatchKernel
  hydro_mesh_reset_ctrl(): void;
  hydro_mesh_add_ctrl(x: number, y: number, z: number, width: number): number;
  hydro_mesh_build_river(segs: number, waterOffsetY: number, bankDepth: number, useTerrain: number): number;
  hydro_mesh_build_lake_disc(radiusX: number, radiusZ: number, thickness: number, radialSegs: number, ringSegs: number): number;
  hydro_mesh_positions_ptr(): number;
  hydro_mesh_normals_ptr(): number;
  hydro_mesh_uvs_ptr(): number;
  hydro_mesh_colors_ptr(): number;
  hydro_mesh_indices_ptr(): number;
  hydro_mesh_vert_count(): number;
  hydro_mesh_index_count(): number;
  hydro_mesh_range_start(r: number): number;
  hydro_mesh_range_count(r: number): number;

  prop_geo_build(propType: number): number;
  prop_geo_positions_ptr(): number;
  prop_geo_normals_ptr(): number;
  prop_geo_uvs_ptr(): number;
  prop_geo_indices_ptr(): number;
  prop_geo_vert_count(): number;
  prop_geo_index_count(): number;
  prop_geo_range_start(r: number): number;
  prop_geo_range_count(r: number): number;
  prop_sample_x_ptr(): number;
  prop_sample_y_ptr(): number;
  prop_sample_z_ptr(): number;
  prop_sample_nx_ptr(): number;
  prop_sample_nz_ptr(): number;
  prop_sample_dist_ptr(): number;
  prop_sample_bridge_ptr(): number;
  prop_solve_placements(sampleCount: number, lateralOffset: number, spacingM: number, startClearance: number, endClearance: number, sidewalkStep: number, bilateral: number): number;
  prop_out_x_ptr(): number;
  prop_out_y_ptr(): number;
  prop_out_z_ptr(): number;
  prop_out_yaw_ptr(): number;
  prop_out_side_ptr(): number;

  cull_batch_pos_x_ptr(): number;
  cull_batch_pos_y_ptr(): number;
  cull_batch_pos_z_ptr(): number;
  cull_batch_yaw_ptr(): number;
  cull_batch_scale_ptr(): number;
  cull_batch_radii_ptr(): number;
  cull_batch_view_proj_ptr(): number;
  cull_batch_extract_frustum(): void;
  cull_batch_compose_trs(count: number, camX: number, camY: number, camZ: number, maxDist: number, nearBypassDist: number, defaultRadius: number): number;
  cull_batch_classify_buildings(count: number, camX: number, camZ: number, interiorCutoffM: number, nearBypassM: number, xRayActive: number, activeIndoorIdx: number): number;
  cull_batch_out_matrices_ptr(): number;
  cull_batch_out_vis_indices_ptr(): number;
  cull_batch_out_vis_mask_ptr(): number;
  cull_batch_out_int_mask_ptr(): number;
  cull_batch_out_frustum_mask_ptr(): number;
  cull_batch_out_lod_ptr(): number;

  // Wave 2 Phase C: MicroclimateAcousticKernel & HydroRunoffStructuralKernel
  micro_env_reset(): void;
  micro_env_add_building(x: number, z: number, halfW: number, halfD: number, height: number, floors: number, activityNoiseDba: number, gsbM: number, isHeavyGlass: number): number;
  micro_env_add_tree(x: number, z: number, isDenseBuffer: number): number;
  micro_env_add_river_pt(x: number, z: number): number;
  micro_env_add_road_seg(midX: number, midZ: number, width: number, baseDba: number): number;
  micro_env_query_x_ptr(): number;
  micro_env_query_z_ptr(): number;
  micro_env_eval_thermal(queryCount: number, baselineTempC: number, tempPerFloor: number, coolPerTree: number, coolPerRiver: number, bldRad: number, treeRad: number, riverRad: number): number;
  micro_env_out_temp_ptr(): number;
  micro_env_out_grass_hex_ptr(): number;
  micro_env_eval_acoustics(windowDampingBiasDba: number): number;
  micro_env_out_road_dba_ptr(): number;
  micro_env_out_act_dba_ptr(): number;
  micro_env_out_rec_dba_ptr(): number;
  micro_env_out_tree_buf_ptr(): number;
  micro_env_out_gsb_atten_ptr(): number;
  micro_env_out_sni_ok_ptr(): number;
  micro_env_eval_solar(sunHourWib: number): number;
  micro_env_out_solar_direct_ptr(): number;
  micro_env_out_svf_ptr(): number;

  runoff_struct_reset_runoff(): void;
  runoff_struct_add_lot(x: number, z: number, w: number, l: number, builtAreaM2: number, kdhPct: number, wellCount: number, bioporeCount: number, neighborImpactM3Hr: number): number;
  runoff_struct_add_mitigation(x: number, z: number, typeCode: number): number;
  runoff_struct_eval_lots(rainfallIntensityMmHr: number, wetnessFactor: number): number;
  runoff_struct_out_depth_cm_ptr(): number;
  runoff_struct_out_unabsorbed_ptr(): number;
  runoff_struct_out_puddle_ptr(): number;
  runoff_struct_out_risk_ptr(): number;
  runoff_struct_reset_structural(): void;
  runoff_struct_add_building(w: number, l: number, floors: number, floorH: number, overhang: number, isModularTimber: number, isSoftStoryPreset: number, isWaterlogged: number): number;
  runoff_struct_eval_structural(maxSpanM: number, maxAspect: number, maxSlenderness: number, maxCantileverM: number): number;
  runoff_struct_out_score_ptr(): number;
  runoff_struct_out_flags_ptr(): number;
  runoff_struct_out_found_depth_ptr(): number;
  runoff_struct_out_cost_idr_ptr(): number;

  // Wave 3 Phase E: PrefabArchetypeKernel, CustomCadGeometryKernel & PlacemakingPropKernel
  prefab_arch_build(archetypeCode: number, width: number, depth: number, floors: number, floorH: number): number;
  prefab_arch_positions_ptr(): number;
  prefab_arch_normals_ptr(): number;
  prefab_arch_uvs_ptr(): number;
  prefab_arch_colors_ptr(): number;
  prefab_arch_indices_ptr(): number;
  prefab_arch_vert_count(): number;
  prefab_arch_index_count(): number;
  prefab_arch_range_start(r: number): number;
  prefab_arch_range_count(r: number): number;

  cad_geo_poly_x_ptr(): number;
  cad_geo_poly_z_ptr(): number;
  cad_geo_build_floor(polyVerts: number, baseY: number, height: number, wallThick: number, includeOpenings: number): number;
  cad_geo_build_wing_roof(mainW: number, mainD: number, wingW: number, wingD: number, wingOffsetX: number, wingOffsetZ: number, baseY: number, roofH: number, isGable: number): number;
  cad_geo_positions_ptr(): number;
  cad_geo_normals_ptr(): number;
  cad_geo_uvs_ptr(): number;
  cad_geo_colors_ptr(): number;
  cad_geo_indices_ptr(): number;
  cad_geo_vert_count(): number;
  cad_geo_index_count(): number;
  cad_geo_range_start(r: number): number;
  cad_geo_range_count(r: number): number;

  place_prop_build(propCode: number, scale: number): number;
  place_prop_positions_ptr(): number;
  place_prop_normals_ptr(): number;
  place_prop_uvs_ptr(): number;
  place_prop_colors_ptr(): number;
  place_prop_indices_ptr(): number;
  place_prop_vert_count(): number;
  place_prop_index_count(): number;
  place_prop_range_start(r: number): number;
  place_prop_range_count(r: number): number;

  // Wave 3 Phase F: Subdivision, Bridge Viaduct & Atmosphere Weather
  subdiv_reset(): void;
  subdiv_poly_x_ptr(): number;
  subdiv_poly_z_ptr(): number;
  subdiv_run(polyVerts: number, patternMode: number, densityMode: number, parkingPolicy: number, roadWidth: number): number;
  subdiv_road_count(): number;
  subdiv_road_ax_ptr(): number;
  subdiv_road_az_ptr(): number;
  subdiv_road_bx_ptr(): number;
  subdiv_road_bz_ptr(): number;
  subdiv_road_ped_ptr(): number;
  subdiv_cul_de_sac_count(): number;
  subdiv_cul_de_sac_x(): number;
  subdiv_cul_de_sac_z(): number;
  subdiv_lot_count(): number;
  subdiv_lot_cx_ptr(): number;
  subdiv_lot_cz_ptr(): number;
  subdiv_lot_w_ptr(): number;
  subdiv_lot_d_ptr(): number;
  subdiv_lot_yaw_ptr(): number;
  subdiv_lot_kdb_ptr(): number;
  subdiv_lot_kdh_ptr(): number;
  subdiv_lot_park_ptr(): number;
  subdiv_fence_count(): number;
  subdiv_fence_ax_ptr(): number;
  subdiv_fence_az_ptr(): number;
  subdiv_fence_bx_ptr(): number;
  subdiv_fence_bz_ptr(): number;
  subdiv_park_cx(): number;
  subdiv_park_cz(): number;
  subdiv_park_radius(): number;

  bridge_mesh_sample_x_ptr(): number;
  bridge_mesh_sample_y_ptr(): number;
  bridge_mesh_sample_z_ptr(): number;
  bridge_mesh_sample_nx_ptr(): number;
  bridge_mesh_sample_nz_ptr(): number;
  bridge_mesh_sample_dist_ptr(): number;
  bridge_mesh_sample_flag_ptr(): number;
  bridge_mesh_build(sampleCount: number, halfTotalWidth: number, deckThick: number, girderDepth: number, pierSpacingM: number, useTerrain: number): number;
  bridge_mesh_positions_ptr(): number;
  bridge_mesh_normals_ptr(): number;
  bridge_mesh_uvs_ptr(): number;
  bridge_mesh_colors_ptr(): number;
  bridge_mesh_indices_ptr(): number;
  bridge_mesh_vert_count(): number;
  bridge_mesh_index_count(): number;
  bridge_mesh_pier_count(): number;
  bridge_mesh_range_start(r: number): number;
  bridge_mesh_range_count(r: number): number;

  atmo_wx_eval_state(hourWib: number, presetCode: number, isRaining: number, dtSec: number, prevWetness: number): void;
  atmo_wx_sun_dir_ptr(): number;
  atmo_wx_zenith_rgb_ptr(): number;
  atmo_wx_horizon_rgb_ptr(): number;
  atmo_wx_fog_rgb_ptr(): number;
  atmo_wx_fog_density(): number;
  atmo_wx_night_glow(): number;
  atmo_wx_wetness(): number;
  atmo_wx_asphalt_roughness(): number;
  atmo_wx_albedo_scale(): number;
  atmo_wx_wind_strength(): number;
  atmo_wx_init_rain(count: number, camX: number, camZ: number, boxHalfSize: number): void;
  atmo_wx_step_rain(count: number, dtSec: number, camX: number, camY: number, camZ: number, windX: number, windZ: number, boxHalfSize: number): number;
  atmo_wx_rain_positions_ptr(): number;
  atmo_wx_synth_biome(geoPresetCode: number, seed: number): number;

  // Wave 4 Phase G: Roof Equipment, Interior Layout Solver & Roof Superstructure
  roof_eq_build(presetCode: number, roofW: number, roofD: number, roofBaseY: number, seed: number): number;
  roof_eq_positions_ptr(): number;
  roof_eq_normals_ptr(): number;
  roof_eq_uvs_ptr(): number;
  roof_eq_colors_ptr(): number;
  roof_eq_indices_ptr(): number;
  roof_eq_vert_count(): number;
  roof_eq_index_count(): number;
  roof_eq_unit_count(): number;
  roof_eq_range_start(r: number): number;
  roof_eq_range_count(r: number): number;

  int_layout_solve(buildingTypeCode: number, width: number, depth: number, floorIndex: number, floorH: number, doorSideAngle: number, seed: number): number;
  int_layout_room_count(): number;
  int_layout_room_type_ptr(): number;
  int_layout_room_x0_ptr(): number;
  int_layout_room_z0_ptr(): number;
  int_layout_room_x1_ptr(): number;
  int_layout_room_z1_ptr(): number;
  int_layout_room_door_x_ptr(): number;
  int_layout_room_door_z_ptr(): number;
  int_layout_item_count(): number;
  int_layout_item_code_ptr(): number;
  int_layout_item_room_ptr(): number;
  int_layout_item_x_ptr(): number;
  int_layout_item_y_ptr(): number;
  int_layout_item_z_ptr(): number;
  int_layout_item_yaw_ptr(): number;
  int_layout_item_hw_ptr(): number;
  int_layout_item_hd_ptr(): number;
  int_layout_usable_area(): number;
  int_layout_circulation_pct(): number;
  int_layout_min_corridor_w(): number;

  roof_super_build(roofStyleCode: number, width: number, depth: number, baseY: number, overhang: number, pitchDeg: number, ridgeHeight: number): number;
  roof_super_positions_ptr(): number;
  roof_super_normals_ptr(): number;
  roof_super_uvs_ptr(): number;
  roof_super_colors_ptr(): number;
  roof_super_indices_ptr(): number;
  roof_super_vert_count(): number;
  roof_super_index_count(): number;
  roof_super_peak_y(): number;
  roof_super_range_start(r: number): number;
  roof_super_range_count(r: number): number;

  // Wave 4 Phase H: Audio DSP, Arch PBR Atlas & Spring/FP Kinematics
  audio_dsp_synth(soundCode: number, frameCount: number, sampleRate: number, intensity: number, windSpeed: number, seed: number): number;
  audio_dsp_left_ptr(): number;
  audio_dsp_right_ptr(): number;
  audio_dsp_rms(): number;
  audio_dsp_peak(): number;

  pbr_atlas_generate(matCode: number, dim: number, wetnessFactor: number, seed: number): number;
  pbr_atlas_albedo_ptr(): number;
  pbr_atlas_roughness_ptr(): number;
  pbr_atlas_height_ptr(): number;
  pbr_atlas_min_rough(): number;
  pbr_atlas_mean_rough(): number;
  pbr_atlas_max_rough(): number;

  spring_kin_reset_springs(): void;
  spring_kin_pos_ptr(): number;
  spring_kin_vel_ptr(): number;
  spring_kin_target_ptr(): number;
  spring_kin_stiffness_ptr(): number;
  spring_kin_damping_ptr(): number;
  spring_kin_active_ptr(): number;
  spring_kin_step_batch(count: number, dtSec: number): number;
  spring_kin_step_orbit(goalTx: number, goalTy: number, goalTz: number, goalRadius: number, goalTheta: number, goalPhi: number, mapSize: number, dampingFactor: number, dtSec: number): void;
  spring_kin_cam_tx(): number;
  spring_kin_cam_tz(): number;
  spring_kin_cam_radius(): number;
  spring_kin_reset_obbs(): void;
  spring_kin_add_obb(cx: number, cz: number, halfW: number, halfD: number, yaw: number, minY: number, maxY: number, hasDoorway: number): number;
  spring_kin_solve_fp(curX: number, curY: number, curZ: number, curVelY: number, curHeading: number, curSpeed: number, wishFwd: number, wishRight: number, wishSteer: number, dtSec: number, eyeHeight: number, playerRadius: number, mapSize: number, xRayGhost: number, jumpPressed: number, drivingMode: number, useTerrain: number): number;
  spring_kin_fp_x(): number;
  spring_kin_fp_y(): number;
  spring_kin_fp_z(): number;
  spring_kin_fp_vel_y(): number;
  spring_kin_fp_heading(): number;
  spring_kin_fp_speed(): number;
  spring_kin_fp_pitch(): number;
  spring_kin_fp_roll(): number;
  spring_kin_fp_collided(): number;

  // Wave 4 Phase I: Binary Snapshot Codec, Lot Eval & Road Splines
  city_bin_reset(): void;
  city_bin_data_ptr(): number;
  city_bin_set_meta(mapSize: number, geo: number, atmo: number, hourWib: number, segs: number): void;
  city_bin_set_counts(tv: number, nc: number, ec: number, bc: number, lc: number): void;
  city_bin_terrain_cm_ptr(): number;
  city_bin_node_x_ptr(): number;
  city_bin_node_y_ptr(): number;
  city_bin_node_z_ptr(): number;
  city_bin_edge_s_ptr(): number;
  city_bin_edge_e_ptr(): number;
  city_bin_edge_t_ptr(): number;
  city_bin_bld_x_ptr(): number;
  city_bin_bld_y_ptr(): number;
  city_bin_bld_z_ptr(): number;
  city_bin_bld_yaw_ptr(): number;
  city_bin_bld_w_ptr(): number;
  city_bin_bld_d_ptr(): number;
  city_bin_bld_floors_ptr(): number;
  city_bin_bld_hash_ptr(): number;
  city_bin_lot_cx_ptr(): number;
  city_bin_lot_cz_ptr(): number;
  city_bin_lot_w_ptr(): number;
  city_bin_lot_d_ptr(): number;
  city_bin_lot_zone_ptr(): number;
  city_bin_encode(): number;
  city_bin_decode(byteLen: number): number;
  city_bin_checksum(): number;
  city_bin_map_size(): number;
  city_bin_bld_count(): number;
  city_bin_node_count(): number;

  lot_eval_reset(): void;
  lot_eval_set_counts(nl: number, nb: number): void;
  lot_eval_lot_cx_ptr(): number;
  lot_eval_lot_cz_ptr(): number;
  lot_eval_lot_w_ptr(): number;
  lot_eval_lot_d_ptr(): number;
  lot_eval_lot_yaw_ptr(): number;
  lot_eval_lot_max_kdb_ptr(): number;
  lot_eval_lot_max_klb_ptr(): number;
  lot_eval_lot_min_kdh_ptr(): number;
  lot_eval_lot_gsb_front_ptr(): number;
  lot_eval_lot_gsb_side_ptr(): number;
  lot_eval_lot_max_fl_ptr(): number;
  lot_eval_lot_req_park_ptr(): number;
  lot_eval_lot_has_park_ptr(): number;
  lot_eval_lot_paved_ptr(): number;
  lot_eval_bld_cx_ptr(): number;
  lot_eval_bld_cz_ptr(): number;
  lot_eval_bld_w_ptr(): number;
  lot_eval_bld_d_ptr(): number;
  lot_eval_bld_floors_ptr(): number;
  lot_eval_run(): number;
  lot_eval_out_kdb_ptr(): number;
  lot_eval_out_klb_ptr(): number;
  lot_eval_out_kdh_ptr(): number;
  lot_eval_out_runoff_ptr(): number;
  lot_eval_out_score_ptr(): number;
  lot_eval_out_v_mask_ptr(): number;
  lot_eval_mean_score(): number;
  lot_eval_compliant_count(): number;

  road_spline_reset(): void;
  road_spline_set_ctrl_count(c: number): void;
  road_spline_ctrl_x_ptr(): number;
  road_spline_ctrl_z_ptr(): number;
  road_spline_sample(sampleCount: number, bridgeDeckLiftY: number, useTerrain: number): number;
  road_spline_out_x_ptr(): number;
  road_spline_out_y_ptr(): number;
  road_spline_out_z_ptr(): number;
  road_spline_out_tx_ptr(): number;
  road_spline_out_tz_ptr(): number;
  road_spline_out_nx_ptr(): number;
  road_spline_out_nz_ptr(): number;
  road_spline_out_dist_ptr(): number;
  road_spline_out_curv_ptr(): number;
  road_spline_total_len(): number;
  road_spline_min_radius(): number;
  road_spline_max_slope_pct(): number;
  road_spline_solve_fillet(cornerX: number, cornerZ: number, dirAx: number, dirAz: number, dirBx: number, dirBz: number, filletRadius: number): number;
  road_spline_fillet_cx(): number;
  road_spline_fillet_cz(): number;
  road_spline_fillet_sweep(): number;

  // Wave 4 Phase J: Catalog Parametric, Gizmo Snap/SAT, Solar/Vent Score & Hydraulic Map Gen
  cat_param_reset(): void;
  cat_param_load_canonical(): number;
  cat_param_match(lotW: number, lotD: number, zoneBitMask: number, maxKdbPct: number, maxKlb: number, maxFloors: number, maxResults: number): number;
  cat_param_out_idx_ptr(): number;
  cat_param_out_score_ptr(): number;
  cat_param_out_rec_w_ptr(): number;
  cat_param_out_rec_d_ptr(): number;
  cat_param_out_rec_fl_ptr(): number;
  cat_param_out_capex_ptr(): number;

  gizmo_ray_reset(): void;
  gizmo_ray_add_edge(ax: number, az: number, bx: number, bz: number, halfW: number): number;
  gizmo_ray_add_obb(cx: number, cz: number, halfW: number, halfD: number, yaw: number): number;
  gizmo_ray_intersect_plane(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, planeY: number): number;
  gizmo_ray_intersect_obb(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, bcx: number, bcy: number, bcz: number, hw: number, hh: number, hd: number, yaw: number): number;
  gizmo_ray_hit_x(): number;
  gizmo_ray_hit_y(): number;
  gizmo_ray_hit_z(): number;
  gizmo_ray_solve_snap(candX: number, candZ: number, candYaw: number, candHalfW: number, candHalfD: number, setbackM: number, snapThresholdM: number, gridStepM: number): number;
  gizmo_ray_snap_x(): number;
  gizmo_ray_snap_z(): number;
  gizmo_ray_snap_yaw(): number;
  gizmo_ray_did_snap(): number;
  gizmo_ray_sat_collided(): number;

  solar_vent_reset(): void;
  solar_vent_set_bld_count(n: number): void;
  solar_vent_bld_cx_ptr(): number;
  solar_vent_bld_cz_ptr(): number;
  solar_vent_bld_w_ptr(): number;
  solar_vent_bld_d_ptr(): number;
  solar_vent_bld_h_ptr(): number;
  solar_vent_bld_heat_ptr(): number;
  solar_vent_eval(hourWib: number, dayOfYear: number, windAzimuthRad: number, cityMeanKdhPct: number, walkabilityScore: number): number;
  solar_vent_alt_deg(): number;
  solar_vent_azim_deg(): number;
  solar_vent_dni(): number;
  solar_vent_pv_kwh(): number;
  solar_vent_city_score(): number;
  solar_vent_permeability(): number;

  map_gen_reset(): void;
  map_gen_erode_terrain(contourStyle: number, erosionDroplets: number, seed: number): number;
  map_gen_skeleton(patternCode: number, mapSize: number, riverMode: number, seed: number): number;
  map_gen_road_ax_ptr(): number;
  map_gen_road_az_ptr(): number;
  map_gen_road_bx_ptr(): number;
  map_gen_road_bz_ptr(): number;
  map_gen_road_type_ptr(): number;
  map_gen_min_h(): number;
  map_gen_max_h(): number;
  map_gen_mean_slope(): number;

  // Wave 4 Phase K: SkyDome, City Economy, Biome Flora Layout & Curtain Wall
  sky_light_eval(hourWib: number, isFoggyOrRainy: number, exposureBiasEv: number): void;
  sky_light_build_stars(count: number, domeRadius: number, seed: number): number;
  sky_light_zenith_ptr(): number;
  sky_light_horizon_ptr(): number;
  sky_light_sun_col_ptr(): number;
  sky_light_sun_intensity(): number;
  sky_light_hemi_intensity(): number;
  sky_light_star_vis(): number;
  sky_light_window_glow(): number;
  sky_light_window_kelvin_ptr(): number;
  sky_light_star_x_ptr(): number;
  sky_light_star_y_ptr(): number;
  sky_light_star_z_ptr(): number;
  sky_light_star_bright_ptr(): number;
  sky_light_star_count(): number;

  city_econ_reset(): void;
  city_econ_add_building(x: number, z: number, footprintM2: number, floors: number, zoneClass: number): number;
  city_econ_add_stop(x: number, z: number): number;
  city_econ_evaluate(cityGreenKdhPct: number, renewableSolarKwhYr: number): number;
  city_econ_total_capex(): number;
  city_econ_annual_tax(): number;
  city_econ_population(): number;
  city_econ_jobs(): number;
  city_econ_power_kva(): number;
  city_econ_water_m3d(): number;
  city_econ_transit_cov_pct(): number;
  city_econ_sustainability(): number;

  biome_layout_reset(): void;
  biome_layout_add_road(ax: number, az: number, bx: number, bz: number, halfW: number): number;
  biome_layout_add_obb(cx: number, cz: number, halfW: number, halfD: number, yaw: number): number;
  biome_layout_scatter(minX: number, maxX: number, minZ: number, maxZ: number, maxTrees: number, seed: number): number;
  biome_layout_resnap(): number;
  biome_layout_count(): number;
  biome_layout_x_ptr(): number;
  biome_layout_y_ptr(): number;
  biome_layout_z_ptr(): number;
  biome_layout_yaw_ptr(): number;
  biome_layout_scale_ptr(): number;
  biome_layout_species_ptr(): number;

  curtain_wall_build(width: number, depth: number, floors: number, floorH: number, nightLitRatio: number, includeBalconies: number, seed: number): number;
  curtain_wall_positions_ptr(): number;
  curtain_wall_normals_ptr(): number;
  curtain_wall_uvs_ptr(): number;
  curtain_wall_colors_ptr(): number;
  curtain_wall_indices_ptr(): number;
  curtain_wall_vert_count(): number;
  curtain_wall_index_count(): number;
  curtain_wall_range_start(r: number): number;
  curtain_wall_range_count(r: number): number;

  // Wave 4 Phase L: Wind, Signal, Crowd, Photo Optics, OTTV Envelope & Coastal Waves
  wind_sway_reset(): void;
  wind_sway_add_bld(cx: number, cz: number, w: number, d: number, h: number): number;
  wind_sway_add_tree(x: number, z: number, h: number, species: number): number;
  wind_sway_eval(timeSec: number, baseWindMs: number, windDirRad: number, gustMult: number): number;
  wind_sway_bend_x_ptr(): number;
  wind_sway_bend_z_ptr(): number;
  wind_sway_mean_speed(): number;
  wind_sway_rustle_db(): number;

  sig_phase_reset(): void;
  sig_phase_add_junction(x: number, z: number, nsDur: number, ewDur: number, off: number): number;
  sig_phase_set_queues(idx: number, nsQ: number, ewQ: number, pedQ: number): void;
  sig_phase_step(dtSec: number, emergencyMult: number): number;
  sig_phase_state_ptr(): number;
  sig_phase_allow_ns_ptr(): number;
  sig_phase_allow_ew_ptr(): number;
  sig_phase_allow_ped_ptr(): number;
  sig_phase_active_ns(): number;
  sig_phase_active_ew(): number;

  crowd_flow_reset(): void;
  crowd_flow_add_obb(cx: number, cz: number, hw: number, hd: number): number;
  crowd_flow_add_goal(x: number, z: number, weight: number): number;
  crowd_flow_add_agent(x: number, z: number, vx: number, vz: number): number;
  crowd_flow_solve(worldHalfSize: number, relaxIters: number, preferredSpeedMs: number): number;
  crowd_flow_steer_x_ptr(): number;
  crowd_flow_steer_z_ptr(): number;
  crowd_flow_mean_speed(): number;

  photo_opt_compute(focalMm: number, fStop: number, focusDistM: number, vpW: number, vpH: number, evBias: number, vignette: number): void;
  photo_opt_fov_v(): number;
  photo_opt_fov_h(): number;
  photo_opt_hyperfocal(): number;
  photo_opt_near_focus(): number;
  photo_opt_far_focus(): number;
  photo_opt_exp_scale(): number;
  photo_opt_export_w(): number;
  photo_opt_export_h(): number;

  ottv_env_reset(): void;
  ottv_env_add_bld(w: number, d: number, floors: number, floorH: number, yaw: number, wwr: number, sc: number, uVal: number): number;
  ottv_env_eval(outdoorTempC: number, solarPeakWm2: number): number;
  ottv_env_out_ottv_ptr(): number;
  ottv_env_out_rttv_ptr(): number;
  ottv_env_out_kwh_ptr(): number;
  ottv_env_out_compliant_ptr(): number;
  ottv_env_mean_ottv(): number;

  wave_hydro_reset(): void;
  wave_hydro_sample_x_ptr(): number;
  wave_hydro_sample_z_ptr(): number;
  wave_hydro_eval(count: number, timeSec: number, windMs: number, waveDirRad: number, seaLevelY: number, useTerrain: number): number;
  wave_hydro_out_y_ptr(): number;
  wave_hydro_out_foam_ptr(): number;
  wave_hydro_max_crest(): number;
  wave_hydro_mean_foam(): number;

  // v14.0 Gate 1: CollisionKernel, VisibilityCullerKernel & ClimateGridKernel
  col_max_bodies?(): number;
  col_max_hits?(): number;
  col_max_queries?(): number;
  col_reset?(cellSize: number): void;
  col_body_count?(): number;
  col_add_aabb?(
    userId: number,
    layerMask: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ): number;
  col_add_obb?(
    userId: number,
    layerMask: number,
    cx: number,
    cz: number,
    halfW: number,
    halfD: number,
    yaw: number,
    minY: number,
    maxY: number
  ): number;
  col_build_broadphase?(count: number, cellSize: number): number;
  col_body_cx_ptr?(): number;
  col_body_cz_ptr?(): number;
  col_body_hw_ptr?(): number;
  col_body_hd_ptr?(): number;
  col_body_yaw_ptr?(): number;
  col_body_min_y_ptr?(): number;
  col_body_max_y_ptr?(): number;
  col_body_layer_ptr?(): number;
  col_body_user_id_ptr?(): number;
  col_body_kind_ptr?(): number;
  col_query_aabb?(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    layerMask: number
  ): number;
  col_test_obb?(
    cx: number,
    cz: number,
    halfW: number,
    halfD: number,
    yaw: number,
    minY: number,
    maxY: number,
    layerMask: number,
    ignoreUserId: number
  ): number;
  col_test_circle?(
    cx: number,
    cz: number,
    radius: number,
    minY: number,
    maxY: number,
    layerMask: number,
    ignoreUserId: number
  ): number;
  col_sweep_obb?(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    halfW: number,
    halfD: number,
    yaw: number,
    minY: number,
    maxY: number,
    layerMask: number,
    ignoreUserId: number,
    maxStepM: number
  ): number;
  col_sweep_circle?(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    radius: number,
    minY: number,
    maxY: number,
    layerMask: number,
    ignoreUserId: number,
    maxStepM: number
  ): number;
  col_out_hit_count?(): number;
  col_out_hit_indices_ptr?(): number;
  col_out_hit_user_ids_ptr?(): number;
  col_out_collided?(): number;
  col_out_hit_body_idx?(): number;
  col_out_hit_user_id?(): number;
  col_out_mtv_x?(): number;
  col_out_mtv_z?(): number;
  col_out_normal_x?(): number;
  col_out_normal_z?(): number;
  col_out_penetration?(): number;
  col_out_sweep_clear?(): number;
  col_out_sweep_toi?(): number;
  col_out_safe_x?(): number;
  col_out_safe_z?(): number;
  col_out_slide_x?(): number;
  col_out_slide_z?(): number;
  col_q_from_x_ptr?(): number;
  col_q_from_z_ptr?(): number;
  col_q_to_x_ptr?(): number;
  col_q_to_z_ptr?(): number;
  col_q_hw_ptr?(): number;
  col_q_hd_ptr?(): number;
  col_q_yaw_ptr?(): number;
  col_q_min_y_ptr?(): number;
  col_q_max_y_ptr?(): number;
  col_q_layer_ptr?(): number;
  col_q_ignore_ptr?(): number;
  col_batch_sweep_obb?(count: number, maxStepM: number): number;
  col_batch_test_circles?(count: number): number;
  col_out_batch_clear_ptr?(): number;
  col_out_batch_toi_ptr?(): number;
  col_out_batch_safe_x_ptr?(): number;
  col_out_batch_safe_z_ptr?(): number;
  col_out_batch_slide_x_ptr?(): number;
  col_out_batch_slide_z_ptr?(): number;
  col_out_batch_norm_x_ptr?(): number;
  col_out_batch_norm_z_ptr?(): number;
  col_out_batch_hit_id_ptr?(): number;

  vis_max_objects?(): number;
  vis_reset?(count: number): void;
  vis_center_x_ptr?(): number;
  vis_center_y_ptr?(): number;
  vis_center_z_ptr?(): number;
  vis_radius_ptr?(): number;
  vis_half_ext_x_ptr?(): number;
  vis_half_ext_y_ptr?(): number;
  vis_half_ext_z_ptr?(): number;
  vis_flags_ptr?(): number;
  vis_prev_lod_ptr?(): number;
  vis_view_proj_ptr?(): number;
  vis_planes_ptr?(): number;
  vis_extract_frustum?(): void;
  vis_set_plane?(planeIdx: number, a: number, b: number, c: number, d: number): void;
  vis_cull_spheres?(
    count: number,
    camX: number,
    camY: number,
    camZ: number,
    lod0Dist: number,
    lod1Dist: number,
    maxDist: number,
    nearBypassDist: number,
    hysteresisM: number
  ): number;
  vis_cull_aabbs?(
    count: number,
    camX: number,
    camY: number,
    camZ: number,
    lod0Dist: number,
    lod1Dist: number,
    maxDist: number,
    nearBypassDist: number,
    hysteresisM: number
  ): number;
  vis_cull_mixed?(
    count: number,
    camX: number,
    camY: number,
    camZ: number,
    lod0Dist: number,
    lod1Dist: number,
    maxDist: number,
    nearBypassDist: number,
    hysteresisM: number
  ): number;
  vis_out_dist_sq_ptr?(): number;
  vis_out_visible_mask_ptr?(): number;
  vis_out_lod_tier_ptr?(): number;
  vis_out_visible_indices_ptr?(): number;
  vis_out_lod0_indices_ptr?(): number;
  vis_out_lod1_indices_ptr?(): number;
  vis_out_lod2_indices_ptr?(): number;
  vis_out_visible_count?(): number;
  vis_out_frustum_culled_count?(): number;
  vis_out_distance_culled_count?(): number;
  vis_out_lod0_count?(): number;
  vis_out_lod1_count?(): number;
  vis_out_lod2_count?(): number;

  climate_max_dim?(): number;
  climate_grid_dim?(): number;
  climate_cell_count?(): number;
  climate_world_size?(): number;
  climate_configure?(worldSizeM: number, requestedDim: number): void;
  climate_sync_ground_from_terrain?(): void;
  climate_ground_ptr?(): number;
  climate_water_depth_ptr?(): number;
  climate_infil_ptr?(): number;
  climate_drain_ptr?(): number;
  climate_runoff_vx_ptr?(): number;
  climate_runoff_vz_ptr?(): number;
  climate_flood_rgba64_ptr?(): number;
  climate_reset_flood_hydrology?(): void;
  climate_apply_lot_kdh?(cx: number, cz: number, halfW: number, halfL: number, kdhRatio: number): void;
  climate_add_drainage_corridor?(ax: number, az: number, bx: number, bz: number, radiusM: number, drainRate: number): void;
  climate_seed_flood_puddle?(worldX: number, worldZ: number, radiusM: number, depthM: number): void;
  climate_clear_flood_water?(): void;
  climate_step_flood?(dtSec: number, rainfallMmHr: number, drainageMultiplier: number): void;
  climate_pack_flood_rgba64?(): void;
  climate_sample_flood_depth?(worldX: number, worldZ: number): number;
  climate_sample_runoff_speed?(worldX: number, worldZ: number): number;
  climate_out_max_flood_depth?(): number;
  climate_out_flooded_area?(): number;
  climate_out_flood_volume?(): number;
  climate_out_peak_runoff_speed?(): number;
  climate_out_flooded_cells?(): number;
  climate_reset_thermal?(): void;
  climate_add_thermal_building?(x: number, z: number, floors: number): number;
  climate_add_thermal_tree?(x: number, z: number): number;
  climate_add_thermal_river_pt?(x: number, z: number): number;
  climate_solve_thermal_grid?(
    baselineTempC: number,
    tempPerFloor: number,
    coolPerTree: number,
    coolPerRiver: number,
    bldRad: number,
    treeRad: number,
    riverRad: number,
    windX: number,
    windZ: number,
    diffusionSteps: number,
    coupleFloodCooling: number
  ): number;
  climate_thermal_temp_ptr?(): number;
  climate_thermal_grass_hex_ptr?(): number;
  climate_sample_thermal_temp?(worldX: number, worldZ: number): number;
  climate_query_x_ptr?(): number;
  climate_query_z_ptr?(): number;
  climate_eval_thermal_queries?(
    queryCount: number,
    baselineTempC: number,
    tempPerFloor: number,
    coolPerTree: number,
    coolPerRiver: number,
    bldRad: number,
    treeRad: number,
    riverRad: number
  ): number;
  climate_out_query_temp_ptr?(): number;
  climate_out_query_grass_ptr?(): number;
  climate_out_mean_temp?(): number;
  climate_out_min_temp?(): number;
  climate_out_max_temp?(): number;
  climate_out_hotspot_cells?(): number;
  climate_out_cool_cells?(): number;
}

export interface WasmCapabilities {
  ready: boolean;
  version: number;
  simd128: boolean;
  maxVehicles: number;
  maxPedestrians: number;
  maxTerrainSegments: number;
  memoryBytes: number;
}

/**
 * Isolated zero-copy C++20/WASM memory arena instance holding paired Terrain, Traffic, and Pedestrian kernels.
 */
export class WasmCoreInstance {
  public readonly exports: ArscityWasmExports;
  public readonly version: number;
  public readonly simd128: boolean;
  public readonly maxVehicles: number;
  public readonly maxPedestrians: number;
  public readonly maxTerrainSegments: number;
  public readonly maxPbrDim: number;

  constructor(module: WebAssembly.Module) {
    const instance = new WebAssembly.Instance(module);
    this.exports = instance.exports as unknown as ArscityWasmExports;
    if (typeof this.exports.__wasm_call_ctors === 'function') {
      this.exports.__wasm_call_ctors();
    }
    this.version = this.exports.arscity_core_version();
    this.simd128 = this.exports.arscity_has_simd128() === 1;
    this.maxVehicles = this.exports.arscity_max_vehicles();
    this.maxPedestrians = this.exports.arscity_max_pedestrians();
    this.maxTerrainSegments = this.exports.arscity_max_terrain_segments();
    this.maxPbrDim = typeof this.exports.pbr_max_dim === 'function' ? this.exports.pbr_max_dim() : 0;
  }

  public f32View(byteOffset: number, length: number): Float32Array {
    return new Float32Array(this.exports.memory.buffer, byteOffset, length);
  }

  public i32View(byteOffset: number, length: number): Int32Array {
    return new Int32Array(this.exports.memory.buffer, byteOffset, length);
  }

  public u32View(byteOffset: number, length: number): Uint32Array {
    return new Uint32Array(this.exports.memory.buffer, byteOffset, length);
  }

  public u8View(byteOffset: number, length: number): Uint8Array {
    return new Uint8Array(this.exports.memory.buffer, byteOffset, length);
  }

  public u8ClampedView(byteOffset: number, length: number): Uint8ClampedArray {
    return new Uint8ClampedArray(this.exports.memory.buffer, byteOffset, length);
  }

  public getCapabilities(): WasmCapabilities {
    return {
      ready: true,
      version: this.version,
      simd128: this.simd128,
      maxVehicles: this.maxVehicles,
      maxPedestrians: this.maxPedestrians,
      maxTerrainSegments: this.maxTerrainSegments,
      memoryBytes: this.exports.memory.buffer.byteLength,
    };
  }
}

export interface WasmAbiCheckResult {
  compatible: boolean;
  actualAbi: number;
  expectedAbi: number;
  fallbackActive: boolean;
  reason: string | null;
}

export class WasmCoreBridge {
  public static readonly EXPECTED_ABI_VERSION = 560;
  private static compiledModule: WebAssembly.Module | null = null;
  private static sharedInstance: WasmCoreInstance | null = null;
  private static initPromise: Promise<boolean> | null = null;
  private static defaultUrl: string = '/wasm/arscity_core.wasm';
  private static abiWarningLogged: boolean = false;
  private static lastFallbackReason: string | null = null;

  private static logWarningOnce(message: string): void {
    this.lastFallbackReason = message;
    if (!this.abiWarningLogged) {
      this.abiWarningLogged = true;
      console.warn(`[WasmCoreBridge] ${message}`);
    }
  }

  public static getLastFallbackReason(): string | null {
    return this.lastFallbackReason;
  }

  /**
   * Verifies runtime WASM ABI version matches the TypeScript bridge contract (default 540).
   * On mismatch or missing binary, logs a structured warning once and cleanly disables WASM
   * so all subsystems operate via the TypeScript fallback without throwing.
   */
  public static assertWasmAbiCompatibility(
    expectedAbi: number = WasmCoreBridge.EXPECTED_ABI_VERSION
  ): WasmAbiCheckResult {
    const inst = this.sharedInstance;
    if (!inst) {
      const reason =
        this.lastFallbackReason ||
        `WASM module belum tersedia (expected ABI ${expectedAbi}); fallback TypeScript aktif.`;
      this.logWarningOnce(reason);
      return {
        compatible: false,
        actualAbi: 0,
        expectedAbi,
        fallbackActive: true,
        reason,
      };
    }

    const actualAbi = inst.version;
    if (actualAbi !== expectedAbi) {
      const reason = `Ketidakcocokan ABI WASM: ditemukan ${actualAbi}, diharapkan ${expectedAbi}. Beralih ke fallback TypeScript.`;
      this.sharedInstance = null;
      this.compiledModule = null;
      this.initPromise = null;
      this.logWarningOnce(reason);
      return {
        compatible: false,
        actualAbi,
        expectedAbi,
        fallbackActive: true,
        reason,
      };
    }

    return {
      compatible: true,
      actualAbi,
      expectedAbi,
      fallbackActive: false,
      reason: null,
    };
  }

  public static isReady(): boolean {
    return this.compiledModule !== null && this.sharedInstance !== null;
  }

  public static getShared(): WasmCoreInstance | null {
    return this.sharedInstance;
  }

  public static getCapabilities(): WasmCapabilities {
    if (!this.sharedInstance) {
      return {
        ready: false,
        version: 0,
        simd128: false,
        maxVehicles: 0,
        maxPedestrians: 0,
        maxTerrainSegments: 0,
        memoryBytes: 0,
      };
    }
    return this.sharedInstance.getCapabilities();
  }

  /**
   * Synchronously initializes the WASM module from raw bytes (zero async latency for tests/workers).
   */
  public static initFromBytes(
    bytes: Uint8Array | ArrayBuffer,
    expectedAbi: number = WasmCoreBridge.EXPECTED_ABI_VERSION
  ): boolean {
    try {
      const mod = new WebAssembly.Module(bytes as BufferSource);
      const inst = new WasmCoreInstance(mod);
      if (inst.version !== expectedAbi) {
        this.compiledModule = null;
        this.sharedInstance = null;
        this.logWarningOnce(
          `Ketidakcocokan ABI WASM saat init: ditemukan ${inst.version}, diharapkan ${expectedAbi}. Fallback TypeScript aktif.`
        );
        return false;
      }
      this.compiledModule = mod;
      this.sharedInstance = inst;
      this.lastFallbackReason = null;
      return true;
    } catch (err) {
      this.compiledModule = null;
      this.sharedInstance = null;
      this.logWarningOnce(
        `Gagal memuat arscity_core.wasm (${err instanceof Error ? err.message : 'invalid binary'}). Fallback TypeScript aktif.`
      );
      return false;
    }
  }

  /**
   * Creates a fresh isolated C++20/WASM memory arena in < 0.4ms once the module is compiled.
   */
  public static createInstanceSync(): WasmCoreInstance | null {
    if (!this.compiledModule) return null;
    try {
      return new WasmCoreInstance(this.compiledModule);
    } catch {
      return null;
    }
  }

  /**
   * Asynchronously loads & compiles `public/wasm/arscity_core.wasm` in Browser or Node.
   * Safe to call multiple times; never throws (falls back cleanly to TypeScript if unavailable).
   */
  public static async init(customUrl?: string): Promise<boolean> {
    if (this.compiledModule && this.sharedInstance) return true;
    if (this.initPromise) return this.initPromise;

    const url = customUrl || this.defaultUrl;
    this.initPromise = (async () => {
      try {
        // 1. Browser runtime: fetch public/wasm/arscity_core.wasm
        if (typeof window !== 'undefined' && typeof fetch === 'function') {
          const response = await fetch(url);
          if (!response.ok) return false;
          const bytes = await response.arrayBuffer();
          return this.initFromBytes(bytes);
        }

        // 2. Node / Vitest runtime: read local built binary directly from public/wasm/arscity_core.wasm
        if (typeof process !== 'undefined' && process.versions?.node) {
          const fsMod = await import(/* @vite-ignore */ 'node:fs');
          const pathMod = await import(/* @vite-ignore */ 'node:path');
          const absPath = pathMod.resolve(process.cwd(), 'public', 'wasm', 'arscity_core.wasm');
          if (!fsMod.existsSync(absPath)) return false;
          const fileBuf = fsMod.readFileSync(absPath);
          return this.initFromBytes(fileBuf);
        }
        return false;
      } catch {
        return false;
      }
    })();

    const ok = await this.initPromise;
    if (!ok) {
      this.initPromise = null;
    }
    return ok;
  }

  /**
   * Resets bridge state (primarily for unit tests exercising TS fallback vs WASM active paths).
   */
  public static resetForTests(): void {
    this.compiledModule = null;
    this.sharedInstance = null;
    this.initPromise = null;
    this.abiWarningLogged = false;
    this.lastFallbackReason = null;
  }

  /**
   * Creates a typed CollisionKernelAdapter (WASM SIMD128 when ready, 100% parity TS fallback otherwise).
   */
  public static createCollisionKernel(
    core?: WasmCoreInstance | null,
    forceTsFallback: boolean = false
  ): CollisionKernelAdapter {
    return new CollisionKernelAdapter(core, forceTsFallback);
  }

  /**
   * Creates a typed VisibilityCullerAdapter (WASM SIMD128 6-plane frustum + LOD packer + TS parity fallback).
   */
  public static createVisibilityCuller(
    core?: WasmCoreInstance | null,
    forceTsFallback: boolean = false
  ): VisibilityCullerAdapter {
    return new VisibilityCullerAdapter(core, forceTsFallback);
  }

  /**
   * Creates a typed ClimateGridAdapter (2D cellular Flood Runoff & Thermal Microclimate solver + TS parity fallback).
   */
  public static createClimateGrid(
    core?: WasmCoreInstance | null,
    forceTsFallback: boolean = false
  ): ClimateGridAdapter {
    return new ClimateGridAdapter(core, forceTsFallback);
  }
}

// ============================================================================
// V14.0 GATE 1 TYPED KERNEL ADAPTERS + 100% PARITY TYPESCRIPT FALLBACKS
// ============================================================================

export const COLLISION_LAYER_BUILDING = 1 << 0;
export const COLLISION_LAYER_VEHICLE = 1 << 1;
export const COLLISION_LAYER_PEDESTRIAN = 1 << 2;
export const COLLISION_LAYER_PROP = 1 << 3;
export const COLLISION_LAYER_TERRAIN = 1 << 4;
export const COLLISION_LAYER_ALL = 0xffffffff;
export const COLLIDER_KIND_AABB = 0;
export const COLLIDER_KIND_OBB = 1;

const MAX_COLLISION_BODIES = 4096;
const MAX_COLLISION_HITS = 256;
const MAX_COLLISION_QUERIES = 1024;
const COLLISION_GRID_TABLE = 4096;
const COLLISION_MAX_GRID_NODES = 16384;
const COLLISION_MAX_LARGE_BODIES = 256;

export interface CollisionOverlapResult {
  collided: boolean;
  hitBodyIdx: number;
  hitUserId: number;
  mtvX: number;
  mtvZ: number;
  normalX: number;
  normalZ: number;
  penetration: number;
  hitCount: number;
}

export interface CollisionSweepResult {
  clear: boolean;
  toi: number;
  safeX: number;
  safeZ: number;
  slideX: number;
  slideZ: number;
  normalX: number;
  normalZ: number;
  penetration: number;
  hitBodyIdx: number;
  hitUserId: number;
}

export interface CollisionBodyBufferInput {
  count: number;
  userId: ArrayLike<number>;
  layerMask: ArrayLike<number>;
  kind: ArrayLike<number>;
  cx: ArrayLike<number>;
  cz: ArrayLike<number>;
  halfW: ArrayLike<number>;
  halfD: ArrayLike<number>;
  yaw: ArrayLike<number>;
  minY: ArrayLike<number>;
  maxY: ArrayLike<number>;
}

export interface CollisionBatchSweepInput {
  count: number;
  fromX: ArrayLike<number>;
  fromZ: ArrayLike<number>;
  toX: ArrayLike<number>;
  toZ: ArrayLike<number>;
  halfW: ArrayLike<number>;
  halfD: ArrayLike<number>;
  yaw: ArrayLike<number>;
  minY: ArrayLike<number>;
  maxY: ArrayLike<number>;
  layerMask: ArrayLike<number>;
  ignoreUserId?: ArrayLike<number>;
}

export interface CollisionBatchSweepOutput {
  clearCount: number;
  clear: Uint8Array;
  toi: Float32Array;
  safeX: Float32Array;
  safeZ: Float32Array;
  slideX: Float32Array;
  slideZ: Float32Array;
  normalX: Float32Array;
  normalZ: Float32Array;
  hitUserId: Int32Array;
}

export interface CollisionBatchCircleOutput {
  collidedCount: number;
  clear: Uint8Array;
  safeX: Float32Array;
  safeZ: Float32Array;
  normalX: Float32Array;
  normalZ: Float32Array;
  hitUserId: Int32Array;
}

function clampNum(v: number, lo: number, hi: number): number {
  return v < lo ? lo : v > hi ? hi : v;
}

function hashCollisionCell(cx: number, cz: number): number {
  const hx = Math.imul(cx | 0, 73856093);
  const hz = Math.imul(cz | 0, 19349663);
  return ((hx ^ hz) >>> 0) & (COLLISION_GRID_TABLE - 1);
}

/**
 * Typed wrapper around C++20/WASM SIMD128 CollisionKernel with 100%-parity TypeScript fallback.
 * Supports flat-buffer AABB/OBB spatial broadphase, 2D SAT narrowphase, and swept segment CCD
 * with binary-refined TOI and collision-free wall-sliding for vehicles & pedestrians.
 */
export class CollisionKernelAdapter {
  private wasmCore: WasmCoreInstance | null = null;
  private readonly forceTsFallback: boolean;

  // TypeScript fallback flat-buffer state (zero per-query heap allocation)
  private cellSize = 16.0;
  private invCellSize = 1.0 / 16.0;
  private bodyCount = 0;

  private readonly bodyCx = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyCz = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyHalfW = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyHalfD = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyYaw = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyMinY = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyMaxY = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyLayerMask = new Uint32Array(MAX_COLLISION_BODIES);
  private readonly bodyUserId = new Int32Array(MAX_COLLISION_BODIES);
  private readonly bodyKind = new Uint8Array(MAX_COLLISION_BODIES);
  private readonly bodyCosYaw = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodySinYaw = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyMinX = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyMaxX = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyMinZ = new Float32Array(MAX_COLLISION_BODIES);
  private readonly bodyMaxZ = new Float32Array(MAX_COLLISION_BODIES);

  private readonly cellHead = new Int32Array(COLLISION_GRID_TABLE).fill(-1);
  private readonly nodeBodyIdx = new Int32Array(COLLISION_MAX_GRID_NODES);
  private readonly nodeCellX = new Int32Array(COLLISION_MAX_GRID_NODES);
  private readonly nodeCellZ = new Int32Array(COLLISION_MAX_GRID_NODES);
  private readonly nodeNext = new Int32Array(COLLISION_MAX_GRID_NODES);
  private gridNodeCount = 0;

  private readonly largeBodies = new Int32Array(COLLISION_MAX_LARGE_BODIES);
  private largeBodyCount = 0;
  private readonly bodyLastStamp = new Uint32Array(MAX_COLLISION_BODIES);
  private queryStamp = 1;

  private readonly scratchCandidates = new Int32Array(MAX_COLLISION_HITS);
  private readonly outHitIndices = new Int32Array(MAX_COLLISION_HITS);
  private readonly outHitUserIds = new Int32Array(MAX_COLLISION_HITS);

  private readonly tsBatchClear = new Uint8Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchToi = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchSafeX = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchSafeZ = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchSlideX = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchSlideZ = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchNormX = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchNormZ = new Float32Array(MAX_COLLISION_QUERIES);
  private readonly tsBatchHitId = new Int32Array(MAX_COLLISION_QUERIES);

  // Reusable narrowphase scratch record
  private readonly tmpHit = { pen: 0, nx: 0, nz: 0, idx: -1 };

  constructor(core?: WasmCoreInstance | null, forceTsFallback: boolean = false) {
    this.forceTsFallback = forceTsFallback;
    if (!forceTsFallback) {
      this.wasmCore = core === undefined ? WasmCoreBridge.getShared() : core;
    }
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = this.forceTsFallback ? null : core;
  }

  private resolveCore(): WasmCoreInstance | null {
    if (this.forceTsFallback) return null;
    if (this.wasmCore && typeof this.wasmCore.exports.col_sweep_obb === 'function') {
      return this.wasmCore;
    }
    const shared = WasmCoreBridge.getShared();
    if (shared && typeof shared.exports.col_sweep_obb === 'function') {
      this.wasmCore = shared;
      return shared;
    }
    return null;
  }

  public isUsingWasm(): boolean {
    return this.resolveCore() !== null;
  }

  public reset(cellSize: number = 16.0): void {
    const core = this.resolveCore();
    if (core && core.exports.col_reset) {
      core.exports.col_reset(cellSize);
      return;
    }
    this.cellSize = cellSize > 1.0 ? cellSize : 16.0;
    this.invCellSize = 1.0 / this.cellSize;
    this.bodyCount = 0;
    this.gridNodeCount = 0;
    this.largeBodyCount = 0;
    this.queryStamp = 1;
    this.cellHead.fill(-1);
    this.bodyLastStamp.fill(0);
  }

  public getBodyCount(): number {
    const core = this.resolveCore();
    if (core && core.exports.col_body_count) {
      return core.exports.col_body_count();
    }
    return this.bodyCount;
  }

  private nextStamp(): number {
    this.queryStamp++;
    if (this.queryStamp >= 0xfffffff0) {
      this.bodyLastStamp.fill(0, 0, this.bodyCount);
      this.queryStamp = 1;
    }
    return this.queryStamp;
  }

  private insertBodyIntoGrid(idx: number): void {
    const minCx = Math.floor(this.bodyMinX[idx] * this.invCellSize);
    const maxCx = Math.floor(this.bodyMaxX[idx] * this.invCellSize);
    const minCz = Math.floor(this.bodyMinZ[idx] * this.invCellSize);
    const maxCz = Math.floor(this.bodyMaxZ[idx] * this.invCellSize);
    const cellSpan = (maxCx - minCx + 1) * (maxCz - minCz + 1);

    if (cellSpan > 16 || this.gridNodeCount + cellSpan > COLLISION_MAX_GRID_NODES) {
      if (this.largeBodyCount < COLLISION_MAX_LARGE_BODIES) {
        this.largeBodies[this.largeBodyCount++] = idx;
      }
      return;
    }

    for (let cz = minCz; cz <= maxCz; cz++) {
      for (let cx = minCx; cx <= maxCx; cx++) {
        const bucket = hashCollisionCell(cx, cz);
        const slot = this.gridNodeCount++;
        this.nodeBodyIdx[slot] = idx;
        this.nodeCellX[slot] = cx;
        this.nodeCellZ[slot] = cz;
        this.nodeNext[slot] = this.cellHead[bucket];
        this.cellHead[bucket] = slot;
      }
    }
  }

  public addAabb(
    userId: number,
    layerMask: number,
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number
  ): number {
    const core = this.resolveCore();
    if (core && core.exports.col_add_aabb) {
      return core.exports.col_add_aabb(userId, layerMask >>> 0, minX, maxX, minY, maxY, minZ, maxZ);
    }
    if (this.bodyCount >= MAX_COLLISION_BODIES) return -1;
    const x0 = Math.min(minX, maxX);
    const x1 = Math.max(minX, maxX);
    const y0 = Math.min(minY, maxY);
    const y1 = Math.max(minY, maxY);
    const z0 = Math.min(minZ, maxZ);
    const z1 = Math.max(minZ, maxZ);
    const idx = this.bodyCount++;
    this.bodyUserId[idx] = userId | 0;
    this.bodyLayerMask[idx] = layerMask >>> 0;
    this.bodyKind[idx] = COLLIDER_KIND_AABB;
    this.bodyCx[idx] = 0.5 * (x0 + x1);
    this.bodyCz[idx] = 0.5 * (z0 + z1);
    this.bodyHalfW[idx] = Math.max(0.001, 0.5 * (x1 - x0));
    this.bodyHalfD[idx] = Math.max(0.001, 0.5 * (z1 - z0));
    this.bodyYaw[idx] = 0;
    this.bodyCosYaw[idx] = 1;
    this.bodySinYaw[idx] = 0;
    this.bodyMinX[idx] = x0;
    this.bodyMaxX[idx] = x1;
    this.bodyMinY[idx] = y0;
    this.bodyMaxY[idx] = y1;
    this.bodyMinZ[idx] = z0;
    this.bodyMaxZ[idx] = z1;
    this.bodyLastStamp[idx] = 0;
    this.insertBodyIntoGrid(idx);
    return idx;
  }

  public addObb(
    userId: number,
    layerMask: number,
    cx: number,
    cz: number,
    halfW: number,
    halfD: number,
    yaw: number,
    minY: number,
    maxY: number
  ): number {
    const core = this.resolveCore();
    if (core && core.exports.col_add_obb) {
      return core.exports.col_add_obb(userId, layerMask >>> 0, cx, cz, halfW, halfD, yaw, minY, maxY);
    }
    if (this.bodyCount >= MAX_COLLISION_BODIES) return -1;
    const hw = Math.max(0.001, Math.abs(halfW));
    const hd = Math.max(0.001, Math.abs(halfD));
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const extX = Math.abs(c) * hw + Math.abs(s) * hd;
    const extZ = Math.abs(s) * hw + Math.abs(c) * hd;
    const idx = this.bodyCount++;
    this.bodyUserId[idx] = userId | 0;
    this.bodyLayerMask[idx] = layerMask >>> 0;
    this.bodyKind[idx] = COLLIDER_KIND_OBB;
    this.bodyCx[idx] = cx;
    this.bodyCz[idx] = cz;
    this.bodyHalfW[idx] = hw;
    this.bodyHalfD[idx] = hd;
    this.bodyYaw[idx] = yaw;
    this.bodyCosYaw[idx] = c;
    this.bodySinYaw[idx] = s;
    this.bodyMinX[idx] = cx - extX;
    this.bodyMaxX[idx] = cx + extX;
    this.bodyMinY[idx] = Math.min(minY, maxY);
    this.bodyMaxY[idx] = Math.max(minY, maxY);
    this.bodyMinZ[idx] = cz - extZ;
    this.bodyMaxZ[idx] = cz + extZ;
    this.bodyLastStamp[idx] = 0;
    this.insertBodyIntoGrid(idx);
    return idx;
  }

  public loadBodiesBatch(input: CollisionBodyBufferInput, cellSize: number = 16.0): number {
    const n = Math.max(0, Math.min(MAX_COLLISION_BODIES, input.count | 0));
    const core = this.resolveCore();
    if (core && core.exports.col_build_broadphase) {
      const ex = core.exports;
      const dstId = core.i32View(ex.col_body_user_id_ptr!(), n);
      const dstLayer = core.u32View(ex.col_body_layer_ptr!(), n);
      const dstKind = core.u8View(ex.col_body_kind_ptr!(), n);
      const dstCx = core.f32View(ex.col_body_cx_ptr!(), n);
      const dstCz = core.f32View(ex.col_body_cz_ptr!(), n);
      const dstHw = core.f32View(ex.col_body_hw_ptr!(), n);
      const dstHd = core.f32View(ex.col_body_hd_ptr!(), n);
      const dstYaw = core.f32View(ex.col_body_yaw_ptr!(), n);
      const dstMinY = core.f32View(ex.col_body_min_y_ptr!(), n);
      const dstMaxY = core.f32View(ex.col_body_max_y_ptr!(), n);
      for (let i = 0; i < n; i++) {
        dstId[i] = input.userId[i] | 0;
        dstLayer[i] = input.layerMask[i] >>> 0;
        dstKind[i] = input.kind[i] & 0xff;
        dstCx[i] = input.cx[i];
        dstCz[i] = input.cz[i];
        dstHw[i] = input.halfW[i];
        dstHd[i] = input.halfD[i];
        dstYaw[i] = input.yaw[i];
        dstMinY[i] = input.minY[i];
        dstMaxY[i] = input.maxY[i];
      }
      return ex.col_build_broadphase!(n, cellSize);
    }

    this.reset(cellSize);
    this.bodyCount = n;
    for (let i = 0; i < n; i++) {
      this.bodyUserId[i] = input.userId[i] | 0;
      this.bodyLayerMask[i] = input.layerMask[i] >>> 0;
      this.bodyKind[i] = input.kind[i] & 0xff;
      this.bodyCx[i] = input.cx[i];
      this.bodyCz[i] = input.cz[i];
      const hw = Math.max(0.001, Math.abs(input.halfW[i]));
      const hd = Math.max(0.001, Math.abs(input.halfD[i]));
      this.bodyHalfW[i] = hw;
      this.bodyHalfD[i] = hd;
      const yaw = input.yaw[i];
      this.bodyYaw[i] = yaw;
      if (this.bodyKind[i] === COLLIDER_KIND_AABB || Math.abs(yaw) < 1e-6) {
        this.bodyCosYaw[i] = 1;
        this.bodySinYaw[i] = 0;
      } else {
        this.bodyCosYaw[i] = Math.cos(yaw);
        this.bodySinYaw[i] = Math.sin(yaw);
      }
      const extX = Math.abs(this.bodyCosYaw[i]) * hw + Math.abs(this.bodySinYaw[i]) * hd;
      const extZ = Math.abs(this.bodySinYaw[i]) * hw + Math.abs(this.bodyCosYaw[i]) * hd;
      this.bodyMinX[i] = this.bodyCx[i] - extX;
      this.bodyMaxX[i] = this.bodyCx[i] + extX;
      this.bodyMinZ[i] = this.bodyCz[i] - extZ;
      this.bodyMaxZ[i] = this.bodyCz[i] + extZ;
      this.bodyMinY[i] = Math.min(input.minY[i], input.maxY[i]);
      this.bodyMaxY[i] = Math.max(input.minY[i], input.maxY[i]);
      this.bodyLastStamp[i] = 0;
    }
    for (let i = 0; i < n; i++) {
      this.insertBodyIntoGrid(i);
    }
    return n;
  }

  private gatherCandidatesTs(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    layerMask: number,
    dst: Int32Array
  ): number {
    const maskU = layerMask >>> 0;
    if (this.bodyCount <= 0 || maskU === 0) return 0;
    const qMinX = Math.min(minX, maxX);
    const qMaxX = Math.max(minX, maxX);
    const qMinY = Math.min(minY, maxY);
    const qMaxY = Math.max(minY, maxY);
    const qMinZ = Math.min(minZ, maxZ);
    const qMaxZ = Math.max(minZ, maxZ);

    const minCx = Math.floor(qMinX * this.invCellSize);
    const maxCx = Math.floor(qMaxX * this.invCellSize);
    const minCz = Math.floor(qMinZ * this.invCellSize);
    const maxCz = Math.floor(qMaxZ * this.invCellSize);
    const cellCount = (maxCx - minCx + 1) * (maxCz - minCz + 1);

    let hitCount = 0;
    if (cellCount > 36) {
      for (let i = 0; i < this.bodyCount && hitCount < MAX_COLLISION_HITS; i++) {
        if ((this.bodyLayerMask[i] & maskU) === 0) continue;
        if (
          this.bodyMinX[i] <= qMaxX &&
          this.bodyMaxX[i] >= qMinX &&
          this.bodyMinZ[i] <= qMaxZ &&
          this.bodyMaxZ[i] >= qMinZ &&
          this.bodyMinY[i] <= qMaxY &&
          this.bodyMaxY[i] >= qMinY
        ) {
          dst[hitCount++] = i;
        }
      }
      return hitCount;
    }

    const stamp = this.nextStamp();
    for (let cz = minCz; cz <= maxCz && hitCount < MAX_COLLISION_HITS; cz++) {
      for (let cx = minCx; cx <= maxCx && hitCount < MAX_COLLISION_HITS; cx++) {
        let slot = this.cellHead[hashCollisionCell(cx, cz)];
        while (slot !== -1 && hitCount < MAX_COLLISION_HITS) {
          if (this.nodeCellX[slot] === cx && this.nodeCellZ[slot] === cz) {
            const bi = this.nodeBodyIdx[slot];
            if (this.bodyLastStamp[bi] !== stamp) {
              this.bodyLastStamp[bi] = stamp;
              if (
                (this.bodyLayerMask[bi] & maskU) !== 0 &&
                this.bodyMinX[bi] <= qMaxX &&
                this.bodyMaxX[bi] >= qMinX &&
                this.bodyMinZ[bi] <= qMaxZ &&
                this.bodyMaxZ[bi] >= qMinZ &&
                this.bodyMinY[bi] <= qMaxY &&
                this.bodyMaxY[bi] >= qMinY
              ) {
                dst[hitCount++] = bi;
              }
            }
          }
          slot = this.nodeNext[slot];
        }
      }
    }

    for (let k = 0; k < this.largeBodyCount && hitCount < MAX_COLLISION_HITS; k++) {
      const bi = this.largeBodies[k];
      if (this.bodyLastStamp[bi] === stamp) continue;
      this.bodyLastStamp[bi] = stamp;
      if (
        (this.bodyLayerMask[bi] & maskU) !== 0 &&
        this.bodyMinX[bi] <= qMaxX &&
        this.bodyMaxX[bi] >= qMinX &&
        this.bodyMinZ[bi] <= qMaxZ &&
        this.bodyMaxZ[bi] >= qMinZ &&
        this.bodyMinY[bi] <= qMaxY &&
        this.bodyMaxY[bi] >= qMinY
      ) {
        dst[hitCount++] = bi;
      }
    }
    return hitCount;
  }

  private satObbVsBodyTs(
    ax: number,
    az: number,
    aHw: number,
    aHd: number,
    aCos: number,
    aSin: number,
    bi: number
  ): boolean {
    const aUx = aCos;
    const aUz = -aSin;
    const aVx = aSin;
    const aVz = aCos;

    const bCos = this.bodyCosYaw[bi];
    const bSin = this.bodySinYaw[bi];
    const bUx = bCos;
    const bUz = -bSin;
    const bVx = bSin;
    const bVz = bCos;
    const bHw = this.bodyHalfW[bi];
    const bHd = this.bodyHalfD[bi];

    const dx = ax - this.bodyCx[bi];
    const dz = az - this.bodyCz[bi];

    let minOverlap = 1e30;
    let bestNx = 1;
    let bestNz = 0;

    for (let k = 0; k < 4; k++) {
      let lx: number;
      let lz: number;
      if (k === 0) {
        lx = aUx;
        lz = aUz;
      } else if (k === 1) {
        lx = aVx;
        lz = aVz;
      } else if (k === 2) {
        lx = bUx;
        lz = bUz;
      } else {
        lx = bVx;
        lz = bVz;
      }

      const rA = Math.abs(aUx * lx + aUz * lz) * aHw + Math.abs(aVx * lx + aVz * lz) * aHd;
      const rB = Math.abs(bUx * lx + bUz * lz) * bHw + Math.abs(bVx * lx + bVz * lz) * bHd;
      const dist = dx * lx + dz * lz;
      const overlap = rA + rB - Math.abs(dist);
      if (overlap <= 1e-6) return false;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        if (dist < 0) {
          bestNx = -lx;
          bestNz = -lz;
        } else {
          bestNx = lx;
          bestNz = lz;
        }
      }
    }

    this.tmpHit.pen = minOverlap;
    this.tmpHit.nx = bestNx;
    this.tmpHit.nz = bestNz;
    return true;
  }

  private circleVsBodyTs(cx: number, cz: number, radius: number, bi: number): boolean {
    const bCos = this.bodyCosYaw[bi];
    const bSin = this.bodySinYaw[bi];
    const bUx = bCos;
    const bUz = -bSin;
    const bVx = bSin;
    const bVz = bCos;
    const bHw = this.bodyHalfW[bi];
    const bHd = this.bodyHalfD[bi];

    const dx = cx - this.bodyCx[bi];
    const dz = cz - this.bodyCz[bi];
    const lx = dx * bUx + dz * bUz;
    const lz = dx * bVx + dz * bVz;
    const clx = clampNum(lx, -bHw, bHw);
    const clz = clampNum(lz, -bHd, bHd);
    const rx = lx - clx;
    const rz = lz - clz;
    const dSq = rx * rx + rz * rz;
    const rSq = radius * radius;
    if (dSq >= rSq - 1e-9) return false;

    if (dSq > 1e-10) {
      const d = Math.sqrt(dSq);
      const invD = 1.0 / d;
      const nLocalX = rx * invD;
      const nLocalZ = rz * invD;
      this.tmpHit.pen = radius - d;
      this.tmpHit.nx = nLocalX * bUx + nLocalZ * bVx;
      this.tmpHit.nz = nLocalX * bUz + nLocalZ * bVz;
      return true;
    }

    const penX = bHw - Math.abs(lx);
    const penZ = bHd - Math.abs(lz);
    let nLocalX = 0;
    let nLocalZ = 0;
    if (penX <= penZ) {
      nLocalX = lx >= 0 ? 1 : -1;
      this.tmpHit.pen = penX + radius;
    } else {
      nLocalZ = lz >= 0 ? 1 : -1;
      this.tmpHit.pen = penZ + radius;
    }
    this.tmpHit.nx = nLocalX * bUx + nLocalZ * bVx;
    this.tmpHit.nz = nLocalX * bUz + nLocalZ * bVz;
    return true;
  }

  private evalObbCandidatesTs(
    cx: number,
    cz: number,
    hw: number,
    hd: number,
    cosY: number,
    sinY: number,
    minY: number,
    maxY: number,
    ignoreUserId: number,
    candCount: number
  ): boolean {
    const extX = Math.abs(cosY) * hw + Math.abs(sinY) * hd;
    const extZ = Math.abs(sinY) * hw + Math.abs(cosY) * hd;
    const qMinX = cx - extX;
    const qMaxX = cx + extX;
    const qMinZ = cz - extZ;
    const qMaxZ = cz + extZ;

    let collided = false;
    let hitIdx = -1;
    let bestPen = 0;
    let bestNx = 0;
    let bestNz = 0;

    for (let k = 0; k < candCount; k++) {
      const bi = this.scratchCandidates[k];
      if (ignoreUserId >= 0 && this.bodyUserId[bi] === ignoreUserId) continue;
      if (
        this.bodyMinX[bi] > qMaxX ||
        this.bodyMaxX[bi] < qMinX ||
        this.bodyMinZ[bi] > qMaxZ ||
        this.bodyMaxZ[bi] < qMinZ ||
        this.bodyMinY[bi] > maxY ||
        this.bodyMaxY[bi] < minY
      ) {
        continue;
      }
      if (this.satObbVsBodyTs(cx, cz, hw, hd, cosY, sinY, bi)) {
        const pen = this.tmpHit.pen;
        if (!collided || pen > bestPen + 1e-6 || (Math.abs(pen - bestPen) <= 1e-6 && bi < hitIdx)) {
          collided = true;
          hitIdx = bi;
          bestPen = pen;
          bestNx = this.tmpHit.nx;
          bestNz = this.tmpHit.nz;
        }
      }
    }
    this.tmpHit.idx = hitIdx;
    this.tmpHit.pen = bestPen;
    this.tmpHit.nx = bestNx;
    this.tmpHit.nz = bestNz;
    return collided;
  }

  private evalCircleCandidatesTs(
    cx: number,
    cz: number,
    radius: number,
    minY: number,
    maxY: number,
    ignoreUserId: number,
    candCount: number
  ): boolean {
    const qMinX = cx - radius;
    const qMaxX = cx + radius;
    const qMinZ = cz - radius;
    const qMaxZ = cz + radius;

    let collided = false;
    let hitIdx = -1;
    let bestPen = 0;
    let bestNx = 0;
    let bestNz = 0;

    for (let k = 0; k < candCount; k++) {
      const bi = this.scratchCandidates[k];
      if (ignoreUserId >= 0 && this.bodyUserId[bi] === ignoreUserId) continue;
      if (
        this.bodyMinX[bi] > qMaxX ||
        this.bodyMaxX[bi] < qMinX ||
        this.bodyMinZ[bi] > qMaxZ ||
        this.bodyMaxZ[bi] < qMinZ ||
        this.bodyMinY[bi] > maxY ||
        this.bodyMaxY[bi] < minY
      ) {
        continue;
      }
      if (this.circleVsBodyTs(cx, cz, radius, bi)) {
        const pen = this.tmpHit.pen;
        if (!collided || pen > bestPen + 1e-6 || (Math.abs(pen - bestPen) <= 1e-6 && bi < hitIdx)) {
          collided = true;
          hitIdx = bi;
          bestPen = pen;
          bestNx = this.tmpHit.nx;
          bestNz = this.tmpHit.nz;
        }
      }
    }
    this.tmpHit.idx = hitIdx;
    this.tmpHit.pen = bestPen;
    this.tmpHit.nx = bestNx;
    this.tmpHit.nz = bestNz;
    return collided;
  }

  public queryAabbBroadphase(
    minX: number,
    maxX: number,
    minY: number,
    maxY: number,
    minZ: number,
    maxZ: number,
    layerMask: number = COLLISION_LAYER_ALL
  ): Int32Array {
    const core = this.resolveCore();
    if (core && core.exports.col_query_aabb) {
      const ex = core.exports;
      const count = ex.col_query_aabb!(minX, maxX, minY, maxY, minZ, maxZ, layerMask >>> 0);
      return core.i32View(ex.col_out_hit_user_ids_ptr!(), count);
    }
    const count = this.gatherCandidatesTs(minX, maxX, minY, maxY, minZ, maxZ, layerMask, this.outHitIndices);
    for (let i = 0; i < count; i++) {
      this.outHitUserIds[i] = this.bodyUserId[this.outHitIndices[i]];
    }
    return this.outHitUserIds.subarray(0, count);
  }

  public testObbOverlap(
    cx: number,
    cz: number,
    halfW: number,
    halfD: number,
    yaw: number,
    minY: number,
    maxY: number,
    layerMask: number = COLLISION_LAYER_ALL,
    ignoreUserId: number = -1,
    out?: CollisionOverlapResult
  ): CollisionOverlapResult {
    const res: CollisionOverlapResult = out ?? {
      collided: false,
      hitBodyIdx: -1,
      hitUserId: -1,
      mtvX: 0,
      mtvZ: 0,
      normalX: 0,
      normalZ: 0,
      penetration: 0,
      hitCount: 0,
    };

    const core = this.resolveCore();
    if (core && core.exports.col_test_obb) {
      const ex = core.exports;
      const collided =
        ex.col_test_obb!(cx, cz, halfW, halfD, yaw, minY, maxY, layerMask >>> 0, ignoreUserId | 0) !== 0;
      res.collided = collided;
      res.hitBodyIdx = ex.col_out_hit_body_idx!();
      res.hitUserId = ex.col_out_hit_user_id!();
      res.mtvX = ex.col_out_mtv_x!();
      res.mtvZ = ex.col_out_mtv_z!();
      res.normalX = ex.col_out_normal_x!();
      res.normalZ = ex.col_out_normal_z!();
      res.penetration = ex.col_out_penetration!();
      res.hitCount = ex.col_out_hit_count!();
      return res;
    }

    const hw = Math.max(0.001, Math.abs(halfW));
    const hd = Math.max(0.001, Math.abs(halfD));
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const extX = Math.abs(c) * hw + Math.abs(s) * hd;
    const extZ = Math.abs(s) * hw + Math.abs(c) * hd;
    const y0 = Math.min(minY, maxY);
    const y1 = Math.max(minY, maxY);
    const candCount = this.gatherCandidatesTs(
      cx - extX,
      cx + extX,
      y0,
      y1,
      cz - extZ,
      cz + extZ,
      layerMask,
      this.scratchCandidates
    );

    res.collided = false;
    res.hitBodyIdx = -1;
    res.hitUserId = -1;
    res.mtvX = 0;
    res.mtvZ = 0;
    res.normalX = 0;
    res.normalZ = 0;
    res.penetration = 0;
    res.hitCount = 0;

    for (let k = 0; k < candCount; k++) {
      const bi = this.scratchCandidates[k];
      if (ignoreUserId >= 0 && this.bodyUserId[bi] === ignoreUserId) continue;
      if (this.satObbVsBodyTs(cx, cz, hw, hd, c, s, bi)) {
        res.hitCount++;
        const pen = this.tmpHit.pen;
        if (!res.collided || pen > res.penetration + 1e-6 || (Math.abs(pen - res.penetration) <= 1e-6 && bi < res.hitBodyIdx)) {
          res.collided = true;
          res.hitBodyIdx = bi;
          res.hitUserId = this.bodyUserId[bi];
          res.penetration = pen;
          res.normalX = this.tmpHit.nx;
          res.normalZ = this.tmpHit.nz;
          res.mtvX = this.tmpHit.nx * pen;
          res.mtvZ = this.tmpHit.nz * pen;
        }
      }
    }
    return res;
  }

  public testCircleOverlap(
    cx: number,
    cz: number,
    radius: number,
    minY: number,
    maxY: number,
    layerMask: number = COLLISION_LAYER_ALL,
    ignoreUserId: number = -1,
    out?: CollisionOverlapResult
  ): CollisionOverlapResult {
    const res: CollisionOverlapResult = out ?? {
      collided: false,
      hitBodyIdx: -1,
      hitUserId: -1,
      mtvX: 0,
      mtvZ: 0,
      normalX: 0,
      normalZ: 0,
      penetration: 0,
      hitCount: 0,
    };

    const core = this.resolveCore();
    if (core && core.exports.col_test_circle) {
      const ex = core.exports;
      const collided =
        ex.col_test_circle!(cx, cz, radius, minY, maxY, layerMask >>> 0, ignoreUserId | 0) !== 0;
      res.collided = collided;
      res.hitBodyIdx = ex.col_out_hit_body_idx!();
      res.hitUserId = ex.col_out_hit_user_id!();
      res.mtvX = ex.col_out_mtv_x!();
      res.mtvZ = ex.col_out_mtv_z!();
      res.normalX = ex.col_out_normal_x!();
      res.normalZ = ex.col_out_normal_z!();
      res.penetration = ex.col_out_penetration!();
      res.hitCount = ex.col_out_hit_count!();
      return res;
    }

    const r = Math.max(0.001, Math.abs(radius));
    const y0 = Math.min(minY, maxY);
    const y1 = Math.max(minY, maxY);
    const candCount = this.gatherCandidatesTs(
      cx - r,
      cx + r,
      y0,
      y1,
      cz - r,
      cz + r,
      layerMask,
      this.scratchCandidates
    );

    res.collided = false;
    res.hitBodyIdx = -1;
    res.hitUserId = -1;
    res.mtvX = 0;
    res.mtvZ = 0;
    res.normalX = 0;
    res.normalZ = 0;
    res.penetration = 0;
    res.hitCount = 0;

    for (let k = 0; k < candCount; k++) {
      const bi = this.scratchCandidates[k];
      if (ignoreUserId >= 0 && this.bodyUserId[bi] === ignoreUserId) continue;
      if (this.circleVsBodyTs(cx, cz, r, bi)) {
        res.hitCount++;
        const pen = this.tmpHit.pen;
        if (!res.collided || pen > res.penetration + 1e-6 || (Math.abs(pen - res.penetration) <= 1e-6 && bi < res.hitBodyIdx)) {
          res.collided = true;
          res.hitBodyIdx = bi;
          res.hitUserId = this.bodyUserId[bi];
          res.penetration = pen;
          res.normalX = this.tmpHit.nx;
          res.normalZ = this.tmpHit.nz;
          res.mtvX = this.tmpHit.nx * pen;
          res.mtvZ = this.tmpHit.nz * pen;
        }
      }
    }
    return res;
  }

  public sweepObbSegment(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    halfW: number,
    halfD: number,
    yaw: number,
    minY: number,
    maxY: number,
    layerMask: number = COLLISION_LAYER_ALL,
    ignoreUserId: number = -1,
    maxStepM: number = 0.45,
    out?: CollisionSweepResult
  ): CollisionSweepResult {
    const res: CollisionSweepResult = out ?? {
      clear: true,
      toi: 1,
      safeX: toX,
      safeZ: toZ,
      slideX: toX,
      slideZ: toZ,
      normalX: 0,
      normalZ: 0,
      penetration: 0,
      hitBodyIdx: -1,
      hitUserId: -1,
    };

    const core = this.resolveCore();
    if (core && core.exports.col_sweep_obb) {
      const ex = core.exports;
      const clear =
        ex.col_sweep_obb!(
          fromX,
          fromZ,
          toX,
          toZ,
          halfW,
          halfD,
          yaw,
          minY,
          maxY,
          layerMask >>> 0,
          ignoreUserId | 0,
          maxStepM
        ) !== 0;
      res.clear = clear;
      res.toi = ex.col_out_sweep_toi!();
      res.safeX = ex.col_out_safe_x!();
      res.safeZ = ex.col_out_safe_z!();
      res.slideX = ex.col_out_slide_x!();
      res.slideZ = ex.col_out_slide_z!();
      res.normalX = ex.col_out_normal_x!();
      res.normalZ = ex.col_out_normal_z!();
      res.penetration = ex.col_out_penetration!();
      res.hitBodyIdx = ex.col_out_hit_body_idx!();
      res.hitUserId = ex.col_out_hit_user_id!();
      return res;
    }

    const hw = Math.max(0.001, Math.abs(halfW));
    const hd = Math.max(0.001, Math.abs(halfD));
    const c = Math.cos(yaw);
    const s = Math.sin(yaw);
    const extX = Math.abs(c) * hw + Math.abs(s) * hd;
    const extZ = Math.abs(s) * hw + Math.abs(c) * hd;
    const y0 = Math.min(minY, maxY);
    const y1 = Math.max(minY, maxY);

    const candCount = this.gatherCandidatesTs(
      Math.min(fromX, toX) - extX - 0.1,
      Math.max(fromX, toX) + extX + 0.1,
      y0,
      y1,
      Math.min(fromZ, toZ) - extZ - 0.1,
      Math.max(fromZ, toZ) + extZ + 0.1,
      layerMask,
      this.scratchCandidates
    );

    res.hitBodyIdx = -1;
    res.hitUserId = -1;
    res.normalX = 0;
    res.normalZ = 0;
    res.penetration = 0;

    if (candCount === 0) {
      res.clear = true;
      res.toi = 1;
      res.safeX = toX;
      res.safeZ = toZ;
      res.slideX = toX;
      res.slideZ = toZ;
      return res;
    }

    const dx = toX - fromX;
    const dz = toZ - fromZ;
    const segLen = Math.hypot(dx, dz);
    const stepSize = clampNum(maxStepM, 0.15, 2.0);
    const steps = segLen <= 1e-5 ? 1 : Math.max(1, Math.min(64, Math.floor(segLen / stepSize) + 1));

    let prevT = 0;
    let hit = false;
    let hitT = 1;
    let hitIdx = -1;
    let hitPen = 0;
    let hitNx = 0;
    let hitNz = 0;

    for (let st = 1; st <= steps; st++) {
      const t = st / steps;
      const px = fromX + dx * t;
      const pz = fromZ + dz * t;
      if (this.evalObbCandidatesTs(px, pz, hw, hd, c, s, y0, y1, ignoreUserId, candCount)) {
        hit = true;
        hitT = t;
        hitIdx = this.tmpHit.idx;
        hitPen = this.tmpHit.pen;
        hitNx = this.tmpHit.nx;
        hitNz = this.tmpHit.nz;
        break;
      }
      prevT = t;
    }

    if (!hit) {
      res.clear = true;
      res.toi = 1;
      res.safeX = toX;
      res.safeZ = toZ;
      res.slideX = toX;
      res.slideZ = toZ;
      return res;
    }

    let lo = prevT;
    let hi = hitT;
    for (let iter = 0; iter < 6; iter++) {
      const mid = 0.5 * (lo + hi);
      if (this.evalObbCandidatesTs(fromX + dx * mid, fromZ + dz * mid, hw, hd, c, s, y0, y1, ignoreUserId, candCount)) {
        hi = mid;
        hitIdx = this.tmpHit.idx;
        hitPen = this.tmpHit.pen;
        hitNx = this.tmpHit.nx;
        hitNz = this.tmpHit.nz;
      } else {
        lo = mid;
      }
    }

    res.clear = false;
    res.toi = lo;
    res.safeX = fromX + dx * lo;
    res.safeZ = fromZ + dz * lo;
    res.hitBodyIdx = hitIdx;
    res.hitUserId = hitIdx >= 0 ? this.bodyUserId[hitIdx] : -1;
    res.penetration = hitPen;
    res.normalX = hitNx;
    res.normalZ = hitNz;

    const remX = toX - res.safeX;
    const remZ = toZ - res.safeZ;
    const dotN = remX * hitNx + remZ * hitNz;
    const slideCandX = res.safeX + (remX - hitNx * dotN);
    const slideCandZ = res.safeZ + (remZ - hitNz * dotN);
    if (this.evalObbCandidatesTs(slideCandX, slideCandZ, hw, hd, c, s, y0, y1, ignoreUserId, candCount)) {
      res.slideX = res.safeX;
      res.slideZ = res.safeZ;
    } else {
      res.slideX = slideCandX;
      res.slideZ = slideCandZ;
    }
    return res;
  }

  public sweepCircleSegment(
    fromX: number,
    fromZ: number,
    toX: number,
    toZ: number,
    radius: number,
    minY: number,
    maxY: number,
    layerMask: number = COLLISION_LAYER_ALL,
    ignoreUserId: number = -1,
    maxStepM: number = 0.35,
    out?: CollisionSweepResult
  ): CollisionSweepResult {
    const res: CollisionSweepResult = out ?? {
      clear: true,
      toi: 1,
      safeX: toX,
      safeZ: toZ,
      slideX: toX,
      slideZ: toZ,
      normalX: 0,
      normalZ: 0,
      penetration: 0,
      hitBodyIdx: -1,
      hitUserId: -1,
    };

    const core = this.resolveCore();
    if (core && core.exports.col_sweep_circle) {
      const ex = core.exports;
      const clear =
        ex.col_sweep_circle!(
          fromX,
          fromZ,
          toX,
          toZ,
          radius,
          minY,
          maxY,
          layerMask >>> 0,
          ignoreUserId | 0,
          maxStepM
        ) !== 0;
      res.clear = clear;
      res.toi = ex.col_out_sweep_toi!();
      res.safeX = ex.col_out_safe_x!();
      res.safeZ = ex.col_out_safe_z!();
      res.slideX = ex.col_out_slide_x!();
      res.slideZ = ex.col_out_slide_z!();
      res.normalX = ex.col_out_normal_x!();
      res.normalZ = ex.col_out_normal_z!();
      res.penetration = ex.col_out_penetration!();
      res.hitBodyIdx = ex.col_out_hit_body_idx!();
      res.hitUserId = ex.col_out_hit_user_id!();
      return res;
    }

    const r = Math.max(0.001, Math.abs(radius));
    const y0 = Math.min(minY, maxY);
    const y1 = Math.max(minY, maxY);
    const candCount = this.gatherCandidatesTs(
      Math.min(fromX, toX) - r - 0.1,
      Math.max(fromX, toX) + r + 0.1,
      y0,
      y1,
      Math.min(fromZ, toZ) - r - 0.1,
      Math.max(fromZ, toZ) + r + 0.1,
      layerMask,
      this.scratchCandidates
    );

    res.hitBodyIdx = -1;
    res.hitUserId = -1;
    res.normalX = 0;
    res.normalZ = 0;
    res.penetration = 0;

    if (candCount === 0) {
      res.clear = true;
      res.toi = 1;
      res.safeX = toX;
      res.safeZ = toZ;
      res.slideX = toX;
      res.slideZ = toZ;
      return res;
    }

    const dx = toX - fromX;
    const dz = toZ - fromZ;
    const segLen = Math.hypot(dx, dz);
    const stepSize = clampNum(maxStepM, 0.15, 2.0);
    const steps = segLen <= 1e-5 ? 1 : Math.max(1, Math.min(64, Math.floor(segLen / stepSize) + 1));

    let prevT = 0;
    let hit = false;
    let hitT = 1;
    let hitIdx = -1;
    let hitPen = 0;
    let hitNx = 0;
    let hitNz = 0;

    for (let st = 1; st <= steps; st++) {
      const t = st / steps;
      if (this.evalCircleCandidatesTs(fromX + dx * t, fromZ + dz * t, r, y0, y1, ignoreUserId, candCount)) {
        hit = true;
        hitT = t;
        hitIdx = this.tmpHit.idx;
        hitPen = this.tmpHit.pen;
        hitNx = this.tmpHit.nx;
        hitNz = this.tmpHit.nz;
        break;
      }
      prevT = t;
    }

    if (!hit) {
      res.clear = true;
      res.toi = 1;
      res.safeX = toX;
      res.safeZ = toZ;
      res.slideX = toX;
      res.slideZ = toZ;
      return res;
    }

    let lo = prevT;
    let hi = hitT;
    for (let iter = 0; iter < 6; iter++) {
      const mid = 0.5 * (lo + hi);
      if (this.evalCircleCandidatesTs(fromX + dx * mid, fromZ + dz * mid, r, y0, y1, ignoreUserId, candCount)) {
        hi = mid;
        hitIdx = this.tmpHit.idx;
        hitPen = this.tmpHit.pen;
        hitNx = this.tmpHit.nx;
        hitNz = this.tmpHit.nz;
      } else {
        lo = mid;
      }
    }

    res.clear = false;
    res.toi = lo;
    res.safeX = fromX + dx * lo;
    res.safeZ = fromZ + dz * lo;
    res.hitBodyIdx = hitIdx;
    res.hitUserId = hitIdx >= 0 ? this.bodyUserId[hitIdx] : -1;
    res.penetration = hitPen;
    res.normalX = hitNx;
    res.normalZ = hitNz;

    const remX = toX - res.safeX;
    const remZ = toZ - res.safeZ;
    const dotN = remX * hitNx + remZ * hitNz;
    const slideCandX = res.safeX + (remX - hitNx * dotN);
    const slideCandZ = res.safeZ + (remZ - hitNz * dotN);
    if (this.evalCircleCandidatesTs(slideCandX, slideCandZ, r, y0, y1, ignoreUserId, candCount)) {
      res.slideX = res.safeX;
      res.slideZ = res.safeZ;
    } else {
      res.slideX = slideCandX;
      res.slideZ = slideCandZ;
    }
    return res;
  }

  public batchSweepObb(input: CollisionBatchSweepInput, maxStepM: number = 0.45): CollisionBatchSweepOutput {
    const n = Math.max(0, Math.min(MAX_COLLISION_QUERIES, input.count | 0));
    const core = this.resolveCore();
    if (core && core.exports.col_batch_sweep_obb) {
      const ex = core.exports;
      const fx = core.f32View(ex.col_q_from_x_ptr!(), n);
      const fz = core.f32View(ex.col_q_from_z_ptr!(), n);
      const tx = core.f32View(ex.col_q_to_x_ptr!(), n);
      const tz = core.f32View(ex.col_q_to_z_ptr!(), n);
      const hw = core.f32View(ex.col_q_hw_ptr!(), n);
      const hd = core.f32View(ex.col_q_hd_ptr!(), n);
      const yw = core.f32View(ex.col_q_yaw_ptr!(), n);
      const y0 = core.f32View(ex.col_q_min_y_ptr!(), n);
      const y1 = core.f32View(ex.col_q_max_y_ptr!(), n);
      const lm = core.u32View(ex.col_q_layer_ptr!(), n);
      const ig = core.i32View(ex.col_q_ignore_ptr!(), n);
      for (let i = 0; i < n; i++) {
        fx[i] = input.fromX[i];
        fz[i] = input.fromZ[i];
        tx[i] = input.toX[i];
        tz[i] = input.toZ[i];
        hw[i] = input.halfW[i];
        hd[i] = input.halfD[i];
        yw[i] = input.yaw[i];
        y0[i] = input.minY[i];
        y1[i] = input.maxY[i];
        lm[i] = input.layerMask[i] >>> 0;
        ig[i] = input.ignoreUserId ? input.ignoreUserId[i] | 0 : -1;
      }
      const clearCount = ex.col_batch_sweep_obb!(n, maxStepM);
      return {
        clearCount,
        clear: core.u8View(ex.col_out_batch_clear_ptr!(), n),
        toi: core.f32View(ex.col_out_batch_toi_ptr!(), n),
        safeX: core.f32View(ex.col_out_batch_safe_x_ptr!(), n),
        safeZ: core.f32View(ex.col_out_batch_safe_z_ptr!(), n),
        slideX: core.f32View(ex.col_out_batch_slide_x_ptr!(), n),
        slideZ: core.f32View(ex.col_out_batch_slide_z_ptr!(), n),
        normalX: core.f32View(ex.col_out_batch_norm_x_ptr!(), n),
        normalZ: core.f32View(ex.col_out_batch_norm_z_ptr!(), n),
        hitUserId: core.i32View(ex.col_out_batch_hit_id_ptr!(), n),
      };
    }

    let clearCount = 0;
    const tmp: CollisionSweepResult = {
      clear: true,
      toi: 1,
      safeX: 0,
      safeZ: 0,
      slideX: 0,
      slideZ: 0,
      normalX: 0,
      normalZ: 0,
      penetration: 0,
      hitBodyIdx: -1,
      hitUserId: -1,
    };
    for (let i = 0; i < n; i++) {
      this.sweepObbSegment(
        input.fromX[i],
        input.fromZ[i],
        input.toX[i],
        input.toZ[i],
        input.halfW[i],
        input.halfD[i],
        input.yaw[i],
        input.minY[i],
        input.maxY[i],
        input.layerMask[i],
        input.ignoreUserId ? input.ignoreUserId[i] : -1,
        maxStepM,
        tmp
      );
      this.tsBatchClear[i] = tmp.clear ? 1 : 0;
      this.tsBatchToi[i] = tmp.toi;
      this.tsBatchSafeX[i] = tmp.safeX;
      this.tsBatchSafeZ[i] = tmp.safeZ;
      this.tsBatchSlideX[i] = tmp.slideX;
      this.tsBatchSlideZ[i] = tmp.slideZ;
      this.tsBatchNormX[i] = tmp.normalX;
      this.tsBatchNormZ[i] = tmp.normalZ;
      this.tsBatchHitId[i] = tmp.hitUserId;
      if (tmp.clear) clearCount++;
    }
    return {
      clearCount,
      clear: this.tsBatchClear.subarray(0, n),
      toi: this.tsBatchToi.subarray(0, n),
      safeX: this.tsBatchSafeX.subarray(0, n),
      safeZ: this.tsBatchSafeZ.subarray(0, n),
      slideX: this.tsBatchSlideX.subarray(0, n),
      slideZ: this.tsBatchSlideZ.subarray(0, n),
      normalX: this.tsBatchNormX.subarray(0, n),
      normalZ: this.tsBatchNormZ.subarray(0, n),
      hitUserId: this.tsBatchHitId.subarray(0, n),
    };
  }

  public batchTestCircles(
    count: number,
    cx: ArrayLike<number>,
    cz: ArrayLike<number>,
    radius: ArrayLike<number>,
    minY: ArrayLike<number>,
    maxY: ArrayLike<number>,
    layerMask: ArrayLike<number>,
    ignoreUserId?: ArrayLike<number>
  ): CollisionBatchCircleOutput {
    const n = Math.max(0, Math.min(MAX_COLLISION_QUERIES, count | 0));
    const core = this.resolveCore();
    if (core && core.exports.col_batch_test_circles) {
      const ex = core.exports;
      const fx = core.f32View(ex.col_q_from_x_ptr!(), n);
      const fz = core.f32View(ex.col_q_from_z_ptr!(), n);
      const rad = core.f32View(ex.col_q_hw_ptr!(), n);
      const y0 = core.f32View(ex.col_q_min_y_ptr!(), n);
      const y1 = core.f32View(ex.col_q_max_y_ptr!(), n);
      const lm = core.u32View(ex.col_q_layer_ptr!(), n);
      const ig = core.i32View(ex.col_q_ignore_ptr!(), n);
      for (let i = 0; i < n; i++) {
        fx[i] = cx[i];
        fz[i] = cz[i];
        rad[i] = radius[i];
        y0[i] = minY[i];
        y1[i] = maxY[i];
        lm[i] = layerMask[i] >>> 0;
        ig[i] = ignoreUserId ? ignoreUserId[i] | 0 : -1;
      }
      const collidedCount = ex.col_batch_test_circles!(n);
      return {
        collidedCount,
        clear: core.u8View(ex.col_out_batch_clear_ptr!(), n),
        safeX: core.f32View(ex.col_out_batch_safe_x_ptr!(), n),
        safeZ: core.f32View(ex.col_out_batch_safe_z_ptr!(), n),
        normalX: core.f32View(ex.col_out_batch_norm_x_ptr!(), n),
        normalZ: core.f32View(ex.col_out_batch_norm_z_ptr!(), n),
        hitUserId: core.i32View(ex.col_out_batch_hit_id_ptr!(), n),
      };
    }

    let collidedCount = 0;
    const tmp: CollisionOverlapResult = {
      collided: false,
      hitBodyIdx: -1,
      hitUserId: -1,
      mtvX: 0,
      mtvZ: 0,
      normalX: 0,
      normalZ: 0,
      penetration: 0,
      hitCount: 0,
    };
    for (let i = 0; i < n; i++) {
      this.testCircleOverlap(
        cx[i],
        cz[i],
        radius[i],
        minY[i],
        maxY[i],
        layerMask[i],
        ignoreUserId ? ignoreUserId[i] : -1,
        tmp
      );
      this.tsBatchClear[i] = tmp.collided ? 0 : 1;
      this.tsBatchSafeX[i] = cx[i] + tmp.mtvX;
      this.tsBatchSafeZ[i] = cz[i] + tmp.mtvZ;
      this.tsBatchNormX[i] = tmp.normalX;
      this.tsBatchNormZ[i] = tmp.normalZ;
      this.tsBatchHitId[i] = tmp.hitUserId;
      if (tmp.collided) collidedCount++;
    }
    return {
      collidedCount,
      clear: this.tsBatchClear.subarray(0, n),
      safeX: this.tsBatchSafeX.subarray(0, n),
      safeZ: this.tsBatchSafeZ.subarray(0, n),
      normalX: this.tsBatchNormX.subarray(0, n),
      normalZ: this.tsBatchNormZ.subarray(0, n),
      hitUserId: this.tsBatchHitId.subarray(0, n),
    };
  }
}

// ----------------------------------------------------------------------------
// VisibilityCullerAdapter (WASM SIMD128 6-Plane Frustum + LOD + TS Parity)
// ----------------------------------------------------------------------------

export const VIS_FLAG_ACTIVE = 1 << 0;
export const VIS_FLAG_ALWAYS_VISIBLE = 1 << 1;
export const VIS_FLAG_USE_AABB = 1 << 2;

export const VIS_LOD_NEAR = 0;
export const VIS_LOD_MID = 1;
export const VIS_LOD_FAR = 2;
export const VIS_LOD_CULLED = 3;

const MAX_VIS_OBJECTS = 16384;

export interface VisibilityCullOptions {
  camX: number;
  camY: number;
  camZ: number;
  lod0Dist: number;
  lod1Dist: number;
  maxDist: number;
  nearBypassDist?: number;
  hysteresisM?: number;
}

export interface VisibilityCullResult {
  visibleCount: number;
  frustumCulledCount: number;
  distanceCulledCount: number;
  lod0Count: number;
  lod1Count: number;
  lod2Count: number;
  visibleIndices: Int32Array;
  lod0Indices: Int32Array;
  lod1Indices: Int32Array;
  lod2Indices: Int32Array;
  visibleMask: Uint8Array;
  lodTier: Uint8Array;
  distSq: Float32Array;
}

function classifyVisLodTier(
  distSq: number,
  prevTier: number,
  lod0Dist: number,
  lod1Dist: number,
  hyst: number
): number {
  const h = Math.max(0, hyst);
  let d0 = lod0Dist;
  let d1 = lod1Dist;
  if (h > 0 && prevTier <= VIS_LOD_FAR) {
    if (prevTier === VIS_LOD_NEAR) {
      d0 = lod0Dist + h;
      d1 = lod1Dist + h;
    } else if (prevTier === VIS_LOD_MID) {
      d0 = Math.max(0, lod0Dist - h);
      d1 = lod1Dist + h;
    } else {
      d0 = Math.max(0, lod0Dist - h);
      d1 = Math.max(0, lod1Dist - h);
    }
  }
  if (distSq <= d0 * d0) return VIS_LOD_NEAR;
  if (distSq <= d1 * d1) return VIS_LOD_MID;
  return VIS_LOD_FAR;
}

/**
 * Typed wrapper around C++20/WASM SIMD128 VisibilityCullerKernel with 100%-parity TS fallback.
 * Performs 6-plane frustum + distance LOD culling and compact visible/LOD-bucket index packing
 * across up to 16,384 objects with zero per-frame allocations.
 */
export class VisibilityCullerAdapter {
  private wasmCore: WasmCoreInstance | null = null;
  private readonly forceTsFallback: boolean;

  private readonly tsCenterX = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsCenterY = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsCenterZ = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsRadius = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsHalfExtX = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsHalfExtY = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsHalfExtZ = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsFlags = new Uint8Array(MAX_VIS_OBJECTS);
  private readonly tsPrevLod = new Uint8Array(MAX_VIS_OBJECTS).fill(VIS_LOD_CULLED);
  private readonly tsViewProj = new Float32Array(16);
  private readonly tsPlanes = new Float32Array(24);
  private readonly tsAbsPlanes = new Float32Array(24);

  private readonly tsOutDistSq = new Float32Array(MAX_VIS_OBJECTS);
  private readonly tsOutVisMask = new Uint8Array(MAX_VIS_OBJECTS);
  private readonly tsOutLodTier = new Uint8Array(MAX_VIS_OBJECTS);
  private readonly tsOutVisIndices = new Int32Array(MAX_VIS_OBJECTS);
  private readonly tsOutLod0Indices = new Int32Array(MAX_VIS_OBJECTS);
  private readonly tsOutLod1Indices = new Int32Array(MAX_VIS_OBJECTS);
  private readonly tsOutLod2Indices = new Int32Array(MAX_VIS_OBJECTS);

  constructor(core?: WasmCoreInstance | null, forceTsFallback: boolean = false) {
    this.forceTsFallback = forceTsFallback;
    if (!forceTsFallback) {
      this.wasmCore = core === undefined ? WasmCoreBridge.getShared() : core;
    }
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = this.forceTsFallback ? null : core;
  }

  private resolveCore(): WasmCoreInstance | null {
    if (this.forceTsFallback) return null;
    if (this.wasmCore && typeof this.wasmCore.exports.vis_cull_spheres === 'function') {
      return this.wasmCore;
    }
    const shared = WasmCoreBridge.getShared();
    if (shared && typeof shared.exports.vis_cull_spheres === 'function') {
      this.wasmCore = shared;
      return shared;
    }
    return null;
  }

  public isUsingWasm(): boolean {
    return this.resolveCore() !== null;
  }

  public getMaxObjects(): number {
    const core = this.resolveCore();
    if (core && core.exports.vis_max_objects) {
      return core.exports.vis_max_objects();
    }
    return MAX_VIS_OBJECTS;
  }

  public reset(count: number = 0): void {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    if (core && core.exports.vis_reset) {
      core.exports.vis_reset(n);
      return;
    }
    for (let i = 0; i < n; i++) {
      this.tsFlags[i] = VIS_FLAG_ACTIVE;
      this.tsPrevLod[i] = VIS_LOD_CULLED;
      this.tsOutVisMask[i] = 0;
      this.tsOutLodTier[i] = VIS_LOD_CULLED;
      this.tsOutDistSq[i] = 0;
    }
  }

  public setFrustumPlane(planeIdx: number, a: number, b: number, c: number, d: number): void {
    if (planeIdx < 0 || planeIdx >= 6) return;
    const core = this.resolveCore();
    if (core && core.exports.vis_set_plane) {
      core.exports.vis_set_plane(planeIdx, a, b, c, d);
      return;
    }
    const len = Math.sqrt(a * a + b * b + c * c);
    const inv = len > 1e-6 ? 1.0 / len : 1.0;
    const na = a * inv;
    const nb = b * inv;
    const nc = c * inv;
    const nd = d * inv;
    const off = planeIdx * 4;
    this.tsPlanes[off + 0] = na;
    this.tsPlanes[off + 1] = nb;
    this.tsPlanes[off + 2] = nc;
    this.tsPlanes[off + 3] = nd;
    this.tsAbsPlanes[off + 0] = Math.abs(na);
    this.tsAbsPlanes[off + 1] = Math.abs(nb);
    this.tsAbsPlanes[off + 2] = Math.abs(nc);
    this.tsAbsPlanes[off + 3] = 0;
  }

  public setViewProjMatrix(elements16: ArrayLike<number>): void {
    const core = this.resolveCore();
    if (core && core.exports.vis_extract_frustum) {
      const vp = core.f32View(core.exports.vis_view_proj_ptr!(), 16);
      for (let i = 0; i < 16; i++) vp[i] = elements16[i];
      core.exports.vis_extract_frustum();
      return;
    }
    for (let i = 0; i < 16; i++) this.tsViewProj[i] = elements16[i];
    const m = this.tsViewProj;
    this.setFrustumPlane(0, m[3] + m[0], m[7] + m[4], m[11] + m[8], m[15] + m[12]);
    this.setFrustumPlane(1, m[3] - m[0], m[7] - m[4], m[11] - m[8], m[15] - m[12]);
    this.setFrustumPlane(2, m[3] + m[1], m[7] + m[5], m[11] + m[9], m[15] + m[13]);
    this.setFrustumPlane(3, m[3] - m[1], m[7] - m[5], m[11] - m[9], m[15] - m[13]);
    this.setFrustumPlane(4, m[3] + m[2], m[7] + m[6], m[11] + m[10], m[15] + m[14]);
    this.setFrustumPlane(5, m[3] - m[2], m[7] - m[6], m[11] - m[10], m[15] - m[14]);
  }

  public getCenterXView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_center_x_ptr!(), n) : this.tsCenterX.subarray(0, n);
  }

  public getCenterYView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_center_y_ptr!(), n) : this.tsCenterY.subarray(0, n);
  }

  public getCenterZView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_center_z_ptr!(), n) : this.tsCenterZ.subarray(0, n);
  }

  public getRadiusView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_radius_ptr!(), n) : this.tsRadius.subarray(0, n);
  }

  public getHalfExtXView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_half_ext_x_ptr!(), n) : this.tsHalfExtX.subarray(0, n);
  }

  public getHalfExtYView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_half_ext_y_ptr!(), n) : this.tsHalfExtY.subarray(0, n);
  }

  public getHalfExtZView(count: number): Float32Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.f32View(core.exports.vis_half_ext_z_ptr!(), n) : this.tsHalfExtZ.subarray(0, n);
  }

  public getFlagsView(count: number): Uint8Array {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    return core ? core.u8View(core.exports.vis_flags_ptr!(), n) : this.tsFlags.subarray(0, n);
  }

  public setSpheres(
    count: number,
    cx: ArrayLike<number>,
    cy: ArrayLike<number>,
    cz: ArrayLike<number>,
    radius: ArrayLike<number>,
    flags?: ArrayLike<number>
  ): void {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    this.reset(n);
    const dstX = this.getCenterXView(n);
    const dstY = this.getCenterYView(n);
    const dstZ = this.getCenterZView(n);
    const dstR = this.getRadiusView(n);
    const dstF = this.getFlagsView(n);
    for (let i = 0; i < n; i++) {
      dstX[i] = cx[i];
      dstY[i] = cy[i];
      dstZ[i] = cz[i];
      dstR[i] = radius[i];
      dstF[i] = flags ? flags[i] & 0xff : VIS_FLAG_ACTIVE;
    }
  }

  public setAabbs(
    count: number,
    cx: ArrayLike<number>,
    cy: ArrayLike<number>,
    cz: ArrayLike<number>,
    hx: ArrayLike<number>,
    hy: ArrayLike<number>,
    hz: ArrayLike<number>,
    flags?: ArrayLike<number>
  ): void {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    this.reset(n);
    const dstX = this.getCenterXView(n);
    const dstY = this.getCenterYView(n);
    const dstZ = this.getCenterZView(n);
    const dstHx = this.getHalfExtXView(n);
    const dstHy = this.getHalfExtYView(n);
    const dstHz = this.getHalfExtZView(n);
    const dstF = this.getFlagsView(n);
    for (let i = 0; i < n; i++) {
      dstX[i] = cx[i];
      dstY[i] = cy[i];
      dstZ[i] = cz[i];
      dstHx[i] = hx[i];
      dstHy[i] = hy[i];
      dstHz[i] = hz[i];
      dstF[i] = flags ? flags[i] & 0xff : VIS_FLAG_ACTIVE | VIS_FLAG_USE_AABB;
    }
  }

  private collectWasmResult(core: WasmCoreInstance, n: number): VisibilityCullResult {
    const ex = core.exports;
    const visCount = ex.vis_out_visible_count!();
    const l0 = ex.vis_out_lod0_count!();
    const l1 = ex.vis_out_lod1_count!();
    const l2 = ex.vis_out_lod2_count!();
    return {
      visibleCount: visCount,
      frustumCulledCount: ex.vis_out_frustum_culled_count!(),
      distanceCulledCount: ex.vis_out_distance_culled_count!(),
      lod0Count: l0,
      lod1Count: l1,
      lod2Count: l2,
      visibleIndices: core.i32View(ex.vis_out_visible_indices_ptr!(), visCount),
      lod0Indices: core.i32View(ex.vis_out_lod0_indices_ptr!(), l0),
      lod1Indices: core.i32View(ex.vis_out_lod1_indices_ptr!(), l1),
      lod2Indices: core.i32View(ex.vis_out_lod2_indices_ptr!(), l2),
      visibleMask: core.u8View(ex.vis_out_visible_mask_ptr!(), n),
      lodTier: core.u8View(ex.vis_out_lod_tier_ptr!(), n),
      distSq: core.f32View(ex.vis_out_dist_sq_ptr!(), n),
    };
  }

  private cullTs(mode: 'sphere' | 'aabb' | 'mixed', count: number, opts: VisibilityCullOptions): VisibilityCullResult {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const safeMaxDist = Math.max(0.1, opts.maxDist);
    const maxDistSq = safeMaxDist * safeMaxDist;
    const nearBypass = Math.max(0, opts.nearBypassDist ?? 0);
    const nearBypassSq = nearBypass * nearBypass;
    const safeLod0 = Math.max(0, opts.lod0Dist);
    const safeLod1 = Math.max(safeLod0, opts.lod1Dist);
    const hyst = opts.hysteresisM ?? 0;

    let visibleCount = 0;
    let frustumCulledCount = 0;
    let distanceCulledCount = 0;
    let lod0Count = 0;
    let lod1Count = 0;
    let lod2Count = 0;

    const p = this.tsPlanes;
    const ap = this.tsAbsPlanes;

    for (let i = 0; i < n; i++) {
      const cx = this.tsCenterX[i];
      const cy = this.tsCenterY[i];
      const cz = this.tsCenterZ[i];
      const dx = cx - opts.camX;
      const dy = cy - opts.camY;
      const dz = cz - opts.camZ;
      const dSq = dx * dx + dy * dy + dz * dz;
      this.tsOutDistSq[i] = dSq;

      const f = this.tsFlags[i];
      if ((f & VIS_FLAG_ACTIVE) === 0) {
        this.tsOutVisMask[i] = 0;
        this.tsOutLodTier[i] = VIS_LOD_CULLED;
        this.tsPrevLod[i] = VIS_LOD_CULLED;
        continue;
      }

      const forceVis = (f & VIS_FLAG_ALWAYS_VISIBLE) !== 0;
      if (!forceVis && dSq > maxDistSq) {
        this.tsOutVisMask[i] = 0;
        this.tsOutLodTier[i] = VIS_LOD_CULLED;
        this.tsPrevLod[i] = VIS_LOD_CULLED;
        distanceCulledCount++;
        continue;
      }

      if (!forceVis && dSq >= nearBypassSq) {
        const useAabb = mode === 'aabb' || (mode === 'mixed' && (f & VIS_FLAG_USE_AABB) !== 0);
        const r = Math.max(0, this.tsRadius[i]);
        const hx = Math.max(0, this.tsHalfExtX[i]);
        const hy = Math.max(0, this.tsHalfExtY[i]);
        const hz = Math.max(0, this.tsHalfExtZ[i]);

        let inside = true;
        for (let pi = 0; pi < 6; pi++) {
          const off = pi * 4;
          const sDist = p[off + 0] * cx + p[off + 1] * cy + p[off + 2] * cz + p[off + 3];
          const rEff = useAabb
            ? ap[off + 0] * hx + ap[off + 1] * hy + ap[off + 2] * hz
            : r;
          if (sDist + rEff < 0) {
            inside = false;
            break;
          }
        }
        if (!inside) {
          this.tsOutVisMask[i] = 0;
          this.tsOutLodTier[i] = VIS_LOD_CULLED;
          this.tsPrevLod[i] = VIS_LOD_CULLED;
          frustumCulledCount++;
          continue;
        }
      }

      const tier = classifyVisLodTier(dSq, this.tsPrevLod[i], safeLod0, safeLod1, hyst);
      this.tsOutVisMask[i] = 1;
      this.tsOutLodTier[i] = tier;
      this.tsPrevLod[i] = tier;
      this.tsOutVisIndices[visibleCount++] = i;
      if (tier === VIS_LOD_NEAR) {
        this.tsOutLod0Indices[lod0Count++] = i;
      } else if (tier === VIS_LOD_MID) {
        this.tsOutLod1Indices[lod1Count++] = i;
      } else {
        this.tsOutLod2Indices[lod2Count++] = i;
      }
    }

    return {
      visibleCount,
      frustumCulledCount,
      distanceCulledCount,
      lod0Count,
      lod1Count,
      lod2Count,
      visibleIndices: this.tsOutVisIndices.subarray(0, visibleCount),
      lod0Indices: this.tsOutLod0Indices.subarray(0, lod0Count),
      lod1Indices: this.tsOutLod1Indices.subarray(0, lod1Count),
      lod2Indices: this.tsOutLod2Indices.subarray(0, lod2Count),
      visibleMask: this.tsOutVisMask.subarray(0, n),
      lodTier: this.tsOutLodTier.subarray(0, n),
      distSq: this.tsOutDistSq.subarray(0, n),
    };
  }

  public cullSpheres(count: number, opts: VisibilityCullOptions): VisibilityCullResult {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    if (core && core.exports.vis_cull_spheres) {
      core.exports.vis_cull_spheres(
        n,
        opts.camX,
        opts.camY,
        opts.camZ,
        opts.lod0Dist,
        opts.lod1Dist,
        opts.maxDist,
        opts.nearBypassDist ?? 0,
        opts.hysteresisM ?? 0
      );
      return this.collectWasmResult(core, n);
    }
    return this.cullTs('sphere', n, opts);
  }

  public cullAabbs(count: number, opts: VisibilityCullOptions): VisibilityCullResult {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    if (core && core.exports.vis_cull_aabbs) {
      core.exports.vis_cull_aabbs(
        n,
        opts.camX,
        opts.camY,
        opts.camZ,
        opts.lod0Dist,
        opts.lod1Dist,
        opts.maxDist,
        opts.nearBypassDist ?? 0,
        opts.hysteresisM ?? 0
      );
      return this.collectWasmResult(core, n);
    }
    return this.cullTs('aabb', n, opts);
  }

  public cullMixed(count: number, opts: VisibilityCullOptions): VisibilityCullResult {
    const n = Math.max(0, Math.min(MAX_VIS_OBJECTS, count | 0));
    const core = this.resolveCore();
    if (core && core.exports.vis_cull_mixed) {
      core.exports.vis_cull_mixed(
        n,
        opts.camX,
        opts.camY,
        opts.camZ,
        opts.lod0Dist,
        opts.lod1Dist,
        opts.maxDist,
        opts.nearBypassDist ?? 0,
        opts.hysteresisM ?? 0
      );
      return this.collectWasmResult(core, n);
    }
    return this.cullTs('mixed', n, opts);
  }
}

// ----------------------------------------------------------------------------
// ClimateGridAdapter (2D Cellular Flood Runoff & Thermal Microclimate + TS Parity)
// ----------------------------------------------------------------------------

const CLIMATE_MAX_DIM = 128;
const CLIMATE_MAX_CELLS = CLIMATE_MAX_DIM * CLIMATE_MAX_DIM;
const CLIMATE_MAX_BUILDINGS = 2048;
const CLIMATE_MAX_TREES = 4096;
const CLIMATE_MAX_RIVERS = 2048;
const CLIMATE_MAX_QUERIES = 2048;

export interface ClimateFloodMetrics {
  gridDim: number;
  worldSize: number;
  maxFloodDepthM: number;
  floodedAreaM2: number;
  totalVolumeM3: number;
  peakRunoffSpeedMs: number;
  floodedCellCount: number;
}

export interface ClimateThermalMetrics {
  gridDim: number;
  worldSize: number;
  meanTempC: number;
  minTempC: number;
  maxTempC: number;
  hotspotCellCount: number;
  coolCellCount: number;
}

export interface ClimateThermalParams {
  baselineTempC: number;
  tempIncreasePerFloor: number;
  coolingPerTree: number;
  coolingPerRiver: number;
  buildingInfluenceRadius: number;
  treeInfluenceRadius: number;
  riverInfluenceRadius: number;
  windX?: number;
  windZ?: number;
  diffusionSteps?: number;
  coupleFloodCooling?: boolean;
}

export interface ClimateThermalQueryResult {
  count: number;
  tempC: Float32Array;
  grassHex: Uint32Array;
}

function classifyClimateGrassHex(tempC: number): number {
  if (tempC <= 27.5) return 0x22c55e;
  if (tempC <= 29.0) return 0x65a30d;
  return 0xd97706;
}

function pointToSegDist2D(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax;
  const dz = bz - az;
  const lenSq = dx * dx + dz * dz;
  if (lenSq < 1e-6) return Math.hypot(px - ax, pz - az);
  const t = clampNum(((px - ax) * dx + (pz - az) * dz) / lenSq, 0, 1);
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}

/**
 * Typed wrapper around C++20/WASM SIMD128 ClimateGridKernel with 100%-parity TypeScript fallback.
 * Unifies adaptive 2D cellular Flood Runoff (64x64 to 128x128 for 400m-2000m maps) and
 * 2D cellular Thermal Microclimate + exact lot-query evaluation.
 */
export class ClimateGridAdapter {
  private wasmCore: WasmCoreInstance | null = null;
  private readonly forceTsFallback: boolean;

  private tsWorldSize = 400.0;
  private tsGridDim = 64;
  private tsCellCount = 64 * 64;
  private tsCellSize = 400.0 / 64.0;

  private readonly tsGround = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsDepth = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsNextDepth = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsInfil = new Float32Array(CLIMATE_MAX_CELLS).fill(0.0025);
  private readonly tsDrain = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsFluxL = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsFluxR = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsFluxT = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsFluxB = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsRunoffVx = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsRunoffVz = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsRgba64 = new Float32Array(64 * 64 * 4);

  private tsMaxDepthM = 0;
  private tsFloodedAreaM2 = 0;
  private tsTotalVolM3 = 0;
  private tsPeakRunoffSpeedMs = 0;
  private tsFloodedCells = 0;

  private readonly tsThermalTemp = new Float32Array(CLIMATE_MAX_CELLS).fill(28.0);
  private readonly tsThermalNext = new Float32Array(CLIMATE_MAX_CELLS).fill(28.0);
  private readonly tsThermalHeat = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsThermalCool = new Float32Array(CLIMATE_MAX_CELLS);
  private readonly tsThermalGrass = new Uint32Array(CLIMATE_MAX_CELLS).fill(0x65a30d);

  private readonly tsBldX = new Float32Array(CLIMATE_MAX_BUILDINGS);
  private readonly tsBldZ = new Float32Array(CLIMATE_MAX_BUILDINGS);
  private readonly tsBldFloors = new Int32Array(CLIMATE_MAX_BUILDINGS);
  private tsBldCount = 0;

  private readonly tsTreeX = new Float32Array(CLIMATE_MAX_TREES);
  private readonly tsTreeZ = new Float32Array(CLIMATE_MAX_TREES);
  private tsTreeCount = 0;

  private readonly tsRiverX = new Float32Array(CLIMATE_MAX_RIVERS);
  private readonly tsRiverZ = new Float32Array(CLIMATE_MAX_RIVERS);
  private tsRiverCount = 0;

  private readonly tsOutQueryTemp = new Float32Array(CLIMATE_MAX_QUERIES);
  private readonly tsOutQueryGrass = new Uint32Array(CLIMATE_MAX_QUERIES);

  private tsMeanTempC = 28.0;
  private tsMinTempC = 28.0;
  private tsMaxTempC = 28.0;
  private tsHotspotCells = 0;
  private tsCoolCells = 0;

  constructor(core?: WasmCoreInstance | null, forceTsFallback: boolean = false) {
    this.forceTsFallback = forceTsFallback;
    if (!forceTsFallback) {
      this.wasmCore = core === undefined ? WasmCoreBridge.getShared() : core;
    }
  }

  public static recommendedDimForMapSize(worldSizeM: number): number {
    if (worldSizeM <= 600.0) return 64;
    if (worldSizeM <= 1200.0) return 96;
    return 128;
  }

  public attachWasmCore(core: WasmCoreInstance | null): void {
    this.wasmCore = this.forceTsFallback ? null : core;
  }

  private resolveCore(): WasmCoreInstance | null {
    if (this.forceTsFallback) return null;
    if (this.wasmCore && typeof this.wasmCore.exports.climate_step_flood === 'function') {
      return this.wasmCore;
    }
    const shared = WasmCoreBridge.getShared();
    if (shared && typeof shared.exports.climate_step_flood === 'function') {
      this.wasmCore = shared;
      return shared;
    }
    return null;
  }

  public isUsingWasm(): boolean {
    return this.resolveCore() !== null;
  }

  public getGridDim(): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_grid_dim) {
      return core.exports.climate_grid_dim();
    }
    return this.tsGridDim;
  }

  public getCellCount(): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_cell_count) {
      return core.exports.climate_cell_count();
    }
    return this.tsCellCount;
  }

  public getWorldSize(): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_world_size) {
      return core.exports.climate_world_size();
    }
    return this.tsWorldSize;
  }

  public configure(worldSizeM: number, requestedDim: number = 0): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_configure) {
      core.exports.climate_configure(worldSizeM, requestedDim | 0);
      return;
    }
    this.tsWorldSize = clampNum(worldSizeM, 40.0, 4000.0);
    const dim =
      requestedDim > 0
        ? Math.max(16, Math.min(CLIMATE_MAX_DIM, requestedDim | 0))
        : ClimateGridAdapter.recommendedDimForMapSize(this.tsWorldSize);
    this.tsGridDim = dim;
    this.tsCellCount = dim * dim;
    this.tsCellSize = this.tsWorldSize / dim;

    const n = this.tsCellCount;
    this.tsGround.fill(0, 0, n);
    this.tsDepth.fill(0, 0, n);
    this.tsNextDepth.fill(0, 0, n);
    this.tsInfil.fill(0.0025, 0, n);
    this.tsDrain.fill(0, 0, n);
    this.tsFluxL.fill(0, 0, n);
    this.tsFluxR.fill(0, 0, n);
    this.tsFluxT.fill(0, 0, n);
    this.tsFluxB.fill(0, 0, n);
    this.tsRunoffVx.fill(0, 0, n);
    this.tsRunoffVz.fill(0, 0, n);
    this.tsRgba64.fill(0);
    this.tsThermalTemp.fill(28.0, 0, n);
    this.tsThermalNext.fill(28.0, 0, n);
    this.tsThermalHeat.fill(0, 0, n);
    this.tsThermalCool.fill(0, 0, n);
    this.tsThermalGrass.fill(0x65a30d, 0, n);

    this.tsMaxDepthM = 0;
    this.tsFloodedAreaM2 = 0;
    this.tsTotalVolM3 = 0;
    this.tsPeakRunoffSpeedMs = 0;
    this.tsFloodedCells = 0;
    this.tsMeanTempC = 28.0;
    this.tsMinTempC = 28.0;
    this.tsMaxTempC = 28.0;
    this.tsHotspotCells = 0;
    this.tsCoolCells = 0;
  }

  public syncGroundFromTerrain(): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_sync_ground_from_terrain) {
      core.exports.climate_sync_ground_from_terrain();
    }
  }

  public getGroundView(): Float32Array {
    const core = this.resolveCore();
    if (core && core.exports.climate_ground_ptr) {
      return core.f32View(core.exports.climate_ground_ptr(), core.exports.climate_cell_count!());
    }
    return this.tsGround.subarray(0, this.tsCellCount);
  }

  public getWaterDepthView(): Float32Array {
    const core = this.resolveCore();
    if (core && core.exports.climate_water_depth_ptr) {
      return core.f32View(core.exports.climate_water_depth_ptr(), core.exports.climate_cell_count!());
    }
    return this.tsDepth.subarray(0, this.tsCellCount);
  }

  public resetFloodHydrology(): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_reset_flood_hydrology) {
      core.exports.climate_reset_flood_hydrology();
      return;
    }
    this.tsInfil.fill(0.0025, 0, this.tsCellCount);
    this.tsDrain.fill(0, 0, this.tsCellCount);
  }

  public applyLotKdh(cx: number, cz: number, halfW: number, halfL: number, kdhRatio: number): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_apply_lot_kdh) {
      core.exports.climate_apply_lot_kdh(cx, cz, halfW, halfL, kdhRatio);
      return;
    }
    const dim = this.tsGridDim;
    const half = this.tsWorldSize * 0.5;
    const denom = Math.max(1, dim - 1);
    const invDenom = 1.0 / denom;
    const safeHw = Math.max(2.0, halfW);
    const safeHl = Math.max(2.0, halfL);
    const infil =
      kdhRatio < 0.15 ? 0.0002 : kdhRatio < 0.25 ? 0.0022 : kdhRatio < 0.35 ? 0.0055 : 0.0095;

    const minCol = Math.max(0, Math.floor(((cx - safeHw + half) / this.tsWorldSize) * denom));
    const maxCol = Math.min(dim - 1, Math.floor(((cx + safeHw + half) / this.tsWorldSize) * denom) + 1);
    const minRow = Math.max(0, Math.floor(((cz - safeHl + half) / this.tsWorldSize) * denom));
    const maxRow = Math.min(dim - 1, Math.floor(((cz + safeHl + half) / this.tsWorldSize) * denom) + 1);

    for (let r = minRow; r <= maxRow; r++) {
      const wz = -half + r * invDenom * this.tsWorldSize;
      if (Math.abs(wz - cz) > safeHl) continue;
      for (let c = minCol; c <= maxCol; c++) {
        const wx = -half + c * invDenom * this.tsWorldSize;
        if (Math.abs(wx - cx) > safeHw) continue;
        this.tsInfil[r * dim + c] = infil;
      }
    }
  }

  public addDrainageCorridor(
    ax: number,
    az: number,
    bx: number,
    bz: number,
    radiusM: number,
    drainRate: number
  ): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_add_drainage_corridor) {
      core.exports.climate_add_drainage_corridor(ax, az, bx, bz, radiusM, drainRate);
      return;
    }
    const dim = this.tsGridDim;
    const half = this.tsWorldSize * 0.5;
    const denom = Math.max(1, dim - 1);
    const invDenom = 1.0 / denom;
    const safeR = Math.max(2.0, radiusM);
    const safeRate = Math.max(0, drainRate);

    const minCol = Math.max(0, Math.floor(((Math.min(ax, bx) - safeR + half) / this.tsWorldSize) * denom));
    const maxCol = Math.min(dim - 1, Math.floor(((Math.max(ax, bx) + safeR + half) / this.tsWorldSize) * denom) + 1);
    const minRow = Math.max(0, Math.floor(((Math.min(az, bz) - safeR + half) / this.tsWorldSize) * denom));
    const maxRow = Math.min(dim - 1, Math.floor(((Math.max(az, bz) + safeR + half) / this.tsWorldSize) * denom) + 1);

    for (let r = minRow; r <= maxRow; r++) {
      const wz = -half + r * invDenom * this.tsWorldSize;
      for (let c = minCol; c <= maxCol; c++) {
        const wx = -half + c * invDenom * this.tsWorldSize;
        const d = pointToSegDist2D(wx, wz, ax, az, bx, bz);
        if (d <= safeR) {
          this.tsDrain[r * dim + c] += safeRate * (1.0 - (d / safeR) * 0.4);
        }
      }
    }
  }

  public seedFloodPuddle(worldX: number, worldZ: number, radiusM: number, depthM: number): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_seed_flood_puddle) {
      core.exports.climate_seed_flood_puddle(worldX, worldZ, radiusM, depthM);
      return;
    }
    const clampedDepth = clampNum(depthM, 0.02, 0.45);
    const safeR = Math.max(1.0, radiusM);
    const dim = this.tsGridDim;
    const half = this.tsWorldSize * 0.5;
    const invDenom = 1.0 / Math.max(1, dim - 1);
    const cellArea = this.tsCellSize * this.tsCellSize;

    let maxD = 0;
    let vol = 0;
    let cells = 0;
    for (let r = 0; r < dim; r++) {
      const wz = -half + r * invDenom * this.tsWorldSize;
      for (let c = 0; c < dim; c++) {
        const wx = -half + c * invDenom * this.tsWorldSize;
        const idx = r * dim + c;
        const d = Math.hypot(wx - worldX, wz - worldZ);
        if (d <= safeR && this.tsGround[idx] >= -0.25) {
          const falloff = Math.cos((d / safeR) * (Math.PI * 0.5));
          const target = clampedDepth * Math.max(0.25, falloff);
          if (target > this.tsDepth[idx]) this.tsDepth[idx] = target;
        }
        if (this.tsDepth[idx] > maxD) maxD = this.tsDepth[idx];
        vol += this.tsDepth[idx] * cellArea;
        if (this.tsDepth[idx] > 0.02 && this.tsGround[idx] >= -0.25) cells++;
      }
    }
    this.tsMaxDepthM = Math.max(this.tsMaxDepthM, maxD);
    this.tsFloodedCells = Math.max(this.tsFloodedCells, cells);
    this.tsFloodedAreaM2 = Math.max(this.tsFloodedAreaM2, cells * cellArea);
    this.tsTotalVolM3 = Math.max(this.tsTotalVolM3, vol);
  }

  public clearFloodWater(): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_clear_flood_water) {
      core.exports.climate_clear_flood_water();
      return;
    }
    const n = this.tsCellCount;
    this.tsDepth.fill(0, 0, n);
    this.tsNextDepth.fill(0, 0, n);
    this.tsFluxL.fill(0, 0, n);
    this.tsFluxR.fill(0, 0, n);
    this.tsFluxT.fill(0, 0, n);
    this.tsFluxB.fill(0, 0, n);
    this.tsRunoffVx.fill(0, 0, n);
    this.tsRunoffVz.fill(0, 0, n);
    this.tsRgba64.fill(0);
    this.tsMaxDepthM = 0;
    this.tsFloodedAreaM2 = 0;
    this.tsTotalVolM3 = 0;
    this.tsPeakRunoffSpeedMs = 0;
    this.tsFloodedCells = 0;
  }

  public stepFlood(dtSec: number, rainfallMmHr: number, drainageMultiplier: number): ClimateFloodMetrics {
    const core = this.resolveCore();
    if (core && core.exports.climate_step_flood) {
      core.exports.climate_step_flood(dtSec, rainfallMmHr, drainageMultiplier);
      return this.getFloodMetrics();
    }

    const dt = clampNum(dtSec, 0.001, 0.10);
    const rainMm = Math.max(0, rainfallMmHr);
    const drainMul = Math.max(0, drainageMultiplier);
    const effectiveRainAdd = ((rainMm * 0.001) / 3600.0) * dt * 180.0;
    const gFactor = 4.5 * dt;
    const damping = 0.86;
    const dryEvap = rainMm <= 0.1 ? 0.015 : 0.0;
    const dim = this.tsGridDim;
    const n = this.tsCellCount;

    for (let i = 0; i < n; i++) {
      const seaDrain = this.tsGround[i] < -0.25 ? 0.025 : 0.0;
      const loss = (this.tsInfil[i] + this.tsDrain[i] * drainMul + seaDrain + dryEvap) * dt;
      this.tsDepth[i] = Math.max(0, this.tsDepth[i] + effectiveRainAdd - loss);
    }

    for (let r = 0; r < dim; r++) {
      const rowBase = r * dim;
      for (let c = 0; c < dim; c++) {
        const idx = rowBase + c;
        const d = this.tsDepth[idx];
        if (d <= 1e-5) {
          this.tsFluxL[idx] = this.tsFluxR[idx] = this.tsFluxT[idx] = this.tsFluxB[idx] = 0;
          continue;
        }
        const h = this.tsGround[idx] + d;
        let fL = c > 0 ? Math.max(0, this.tsFluxL[idx] * damping + gFactor * (h - (this.tsGround[idx - 1] + this.tsDepth[idx - 1]))) : 0;
        let fR = c < dim - 1 ? Math.max(0, this.tsFluxR[idx] * damping + gFactor * (h - (this.tsGround[idx + 1] + this.tsDepth[idx + 1]))) : 0;
        let fT = r > 0 ? Math.max(0, this.tsFluxT[idx] * damping + gFactor * (h - (this.tsGround[idx - dim] + this.tsDepth[idx - dim]))) : 0;
        let fB = r < dim - 1 ? Math.max(0, this.tsFluxB[idx] * damping + gFactor * (h - (this.tsGround[idx + dim] + this.tsDepth[idx + dim]))) : 0;

        const outSum = fL + fR + fT + fB;
        if (outSum * dt > d && outSum > 1e-8) {
          const k = d / (outSum * dt + 1e-7);
          fL *= k;
          fR *= k;
          fT *= k;
          fB *= k;
        }
        this.tsFluxL[idx] = fL;
        this.tsFluxR[idx] = fR;
        this.tsFluxT[idx] = fT;
        this.tsFluxB[idx] = fB;
      }
    }

    const cellArea = this.tsCellSize * this.tsCellSize;
    let maxDepth = 0;
    let totalVol = 0;
    let peakSpeedSq = 0;
    let floodedCells = 0;

    for (let r = 0; r < dim; r++) {
      const rowBase = r * dim;
      for (let c = 0; c < dim; c++) {
        const idx = rowBase + c;
        const inL = c > 0 ? this.tsFluxR[idx - 1] : 0;
        const inR = c < dim - 1 ? this.tsFluxL[idx + 1] : 0;
        const inT = r > 0 ? this.tsFluxB[idx - dim] : 0;
        const inB = r < dim - 1 ? this.tsFluxT[idx + dim] : 0;
        const outSum = this.tsFluxL[idx] + this.tsFluxR[idx] + this.tsFluxT[idx] + this.tsFluxB[idx];
        const nextD = Math.max(0, this.tsDepth[idx] + (inL + inR + inT + inB - outSum) * dt);
        this.tsNextDepth[idx] = Number.isFinite(nextD) ? nextD : 0;

        const vx = inL + this.tsFluxR[idx] - (inR + this.tsFluxL[idx]);
        const vz = inT + this.tsFluxB[idx] - (inB + this.tsFluxT[idx]);
        this.tsRunoffVx[idx] = vx;
        this.tsRunoffVz[idx] = vz;
        const spdSq = vx * vx + vz * vz;
        if (spdSq > peakSpeedSq) peakSpeedSq = spdSq;

        if (this.tsNextDepth[idx] > maxDepth) maxDepth = this.tsNextDepth[idx];
        totalVol += this.tsNextDepth[idx] * cellArea;
        if (this.tsNextDepth[idx] > 0.03 && this.tsGround[idx] >= -0.25) floodedCells++;
      }
    }

    this.tsDepth.set(this.tsNextDepth.subarray(0, n), 0);
    this.tsMaxDepthM = maxDepth;
    this.tsFloodedCells = floodedCells;
    this.tsFloodedAreaM2 = floodedCells * cellArea;
    this.tsTotalVolM3 = totalVol;
    this.tsPeakRunoffSpeedMs = Math.sqrt(peakSpeedSq);
    return this.getFloodMetrics();
  }

  public getFloodMetrics(): ClimateFloodMetrics {
    const core = this.resolveCore();
    if (core && core.exports.climate_out_max_flood_depth) {
      const ex = core.exports;
      return {
        gridDim: ex.climate_grid_dim!(),
        worldSize: ex.climate_world_size!(),
        maxFloodDepthM: ex.climate_out_max_flood_depth!(),
        floodedAreaM2: ex.climate_out_flooded_area!(),
        totalVolumeM3: ex.climate_out_flood_volume!(),
        peakRunoffSpeedMs: ex.climate_out_peak_runoff_speed!(),
        floodedCellCount: ex.climate_out_flooded_cells!(),
      };
    }
    return {
      gridDim: this.tsGridDim,
      worldSize: this.tsWorldSize,
      maxFloodDepthM: this.tsMaxDepthM,
      floodedAreaM2: this.tsFloodedAreaM2,
      totalVolumeM3: this.tsTotalVolM3,
      peakRunoffSpeedMs: this.tsPeakRunoffSpeedMs,
      floodedCellCount: this.tsFloodedCells,
    };
  }

  public packFloodRgba64(target?: Float32Array): Float32Array {
    const core = this.resolveCore();
    if (core && core.exports.climate_pack_flood_rgba64) {
      core.exports.climate_pack_flood_rgba64();
      const src = core.f32View(core.exports.climate_flood_rgba64_ptr!(), 64 * 64 * 4);
      if (target) {
        target.set(src);
        return target;
      }
      return src;
    }

    const dst = target ?? this.tsRgba64;
    const dim = this.tsGridDim;
    if (dim === 64) {
      for (let i = 0; i < 64 * 64; i++) {
        const base = i * 4;
        dst[base + 0] = this.tsGround[i];
        dst[base + 1] = this.tsDepth[i];
        dst[base + 2] = Math.hypot(this.tsRunoffVx[i], this.tsRunoffVz[i]);
        dst[base + 3] = 1.0;
      }
      return dst;
    }

    const scale = (dim - 1) / 63.0;
    for (let r = 0; r < 64; r++) {
      const srcR = r * scale;
      const r0 = Math.min(dim - 1, Math.max(0, Math.floor(srcR)));
      const r1 = Math.min(dim - 1, r0 + 1);
      const tz = srcR - r0;
      for (let c = 0; c < 64; c++) {
        const srcC = c * scale;
        const c0 = Math.min(dim - 1, Math.max(0, Math.floor(srcC)));
        const c1 = Math.min(dim - 1, c0 + 1);
        const tx = srcC - c0;
        const i00 = r0 * dim + c0;
        const i10 = r0 * dim + c1;
        const i01 = r1 * dim + c0;
        const i11 = r1 * dim + c1;
        const g =
          (this.tsGround[i00] + (this.tsGround[i10] - this.tsGround[i00]) * tx) * (1 - tz) +
          (this.tsGround[i01] + (this.tsGround[i11] - this.tsGround[i01]) * tx) * tz;
        const d =
          (this.tsDepth[i00] + (this.tsDepth[i10] - this.tsDepth[i00]) * tx) * (1 - tz) +
          (this.tsDepth[i01] + (this.tsDepth[i11] - this.tsDepth[i01]) * tx) * tz;
        const vx =
          (this.tsRunoffVx[i00] + (this.tsRunoffVx[i10] - this.tsRunoffVx[i00]) * tx) * (1 - tz) +
          (this.tsRunoffVx[i01] + (this.tsRunoffVx[i11] - this.tsRunoffVx[i01]) * tx) * tz;
        const vz =
          (this.tsRunoffVz[i00] + (this.tsRunoffVz[i10] - this.tsRunoffVz[i00]) * tx) * (1 - tz) +
          (this.tsRunoffVz[i01] + (this.tsRunoffVz[i11] - this.tsRunoffVz[i01]) * tx) * tz;
        const base = (r * 64 + c) * 4;
        dst[base + 0] = g;
        dst[base + 1] = d;
        dst[base + 2] = Math.hypot(vx, vz);
        dst[base + 3] = 1.0;
      }
    }
    return dst;
  }

  public sampleFloodDepthAt(worldX: number, worldZ: number): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_sample_flood_depth) {
      return core.exports.climate_sample_flood_depth(worldX, worldZ);
    }
    return this.bilinearSampleTs(this.tsDepth, worldX, worldZ);
  }

  public sampleRunoffSpeedAt(worldX: number, worldZ: number): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_sample_runoff_speed) {
      return core.exports.climate_sample_runoff_speed(worldX, worldZ);
    }
    const vx = this.bilinearSampleTs(this.tsRunoffVx, worldX, worldZ);
    const vz = this.bilinearSampleTs(this.tsRunoffVz, worldX, worldZ);
    return Math.hypot(vx, vz);
  }

  private bilinearSampleTs(arr: Float32Array, worldX: number, worldZ: number): number {
    const dim = this.tsGridDim;
    const half = this.tsWorldSize * 0.5;
    const nx = clampNum((worldX + half) / this.tsWorldSize, 0, 1);
    const nz = clampNum((worldZ + half) / this.tsWorldSize, 0, 1);
    const denom = Math.max(1, dim - 1);
    const colF = nx * denom;
    const rowF = nz * denom;
    const c0 = Math.min(dim - 1, Math.max(0, Math.floor(colF)));
    const r0 = Math.min(dim - 1, Math.max(0, Math.floor(rowF)));
    const c1 = Math.min(dim - 1, c0 + 1);
    const r1 = Math.min(dim - 1, r0 + 1);
    const tx = colF - c0;
    const tz = rowF - r0;
    const v00 = arr[r0 * dim + c0];
    const v10 = arr[r0 * dim + c1];
    const v01 = arr[r1 * dim + c0];
    const v11 = arr[r1 * dim + c1];
    const v0 = v00 + (v10 - v00) * tx;
    const v1 = v01 + (v11 - v01) * tx;
    return v0 + (v1 - v0) * tz;
  }

  public resetThermalEntities(): void {
    const core = this.resolveCore();
    if (core && core.exports.climate_reset_thermal) {
      core.exports.climate_reset_thermal();
      return;
    }
    this.tsBldCount = 0;
    this.tsTreeCount = 0;
    this.tsRiverCount = 0;
  }

  public addThermalBuilding(x: number, z: number, floors: number): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_add_thermal_building) {
      return core.exports.climate_add_thermal_building(x, z, Math.max(1, floors | 0));
    }
    if (this.tsBldCount >= CLIMATE_MAX_BUILDINGS) return -1;
    const idx = this.tsBldCount++;
    this.tsBldX[idx] = x;
    this.tsBldZ[idx] = z;
    this.tsBldFloors[idx] = Math.max(1, floors | 0);
    return idx;
  }

  public addThermalTree(x: number, z: number): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_add_thermal_tree) {
      return core.exports.climate_add_thermal_tree(x, z);
    }
    if (this.tsTreeCount >= CLIMATE_MAX_TREES) return -1;
    const idx = this.tsTreeCount++;
    this.tsTreeX[idx] = x;
    this.tsTreeZ[idx] = z;
    return idx;
  }

  public addThermalRiverPoint(x: number, z: number): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_add_thermal_river_pt) {
      return core.exports.climate_add_thermal_river_pt(x, z);
    }
    if (this.tsRiverCount >= CLIMATE_MAX_RIVERS) return -1;
    const idx = this.tsRiverCount++;
    this.tsRiverX[idx] = x;
    this.tsRiverZ[idx] = z;
    return idx;
  }

  public solveThermalGrid(params: ClimateThermalParams): ClimateThermalMetrics {
    const windX = params.windX ?? 0;
    const windZ = params.windZ ?? 0;
    const diffusionSteps = params.diffusionSteps ?? 2;
    const coupleFlood = params.coupleFloodCooling ? 1 : 0;

    const core = this.resolveCore();
    if (core && core.exports.climate_solve_thermal_grid) {
      core.exports.climate_solve_thermal_grid(
        params.baselineTempC,
        params.tempIncreasePerFloor,
        params.coolingPerTree,
        params.coolingPerRiver,
        params.buildingInfluenceRadius,
        params.treeInfluenceRadius,
        params.riverInfluenceRadius,
        windX,
        windZ,
        diffusionSteps | 0,
        coupleFlood
      );
      return this.getThermalMetrics();
    }

    const dim = this.tsGridDim;
    const n = this.tsCellCount;
    const half = this.tsWorldSize * 0.5;
    const denom = Math.max(1, dim - 1);
    const invDenom = 1.0 / denom;

    const safeBldR = Math.max(1.0, params.buildingInfluenceRadius);
    const safeTreeR = Math.max(1.0, params.treeInfluenceRadius);
    const safeRiverR = Math.max(1.0, params.riverInfluenceRadius);
    const safeBldRSq = safeBldR * safeBldR;
    const safeTreeRSq = safeTreeR * safeTreeR;
    const safeRiverRSq = safeRiverR * safeRiverR;
    const riverSentinel = safeRiverRSq + 1.0;

    this.tsThermalHeat.fill(0, 0, n);
    this.tsThermalCool.fill(0, 0, n);
    this.tsThermalNext.fill(riverSentinel, 0, n);

    for (let b = 0; b < this.tsBldCount; b++) {
      const bx = this.tsBldX[b];
      const bz = this.tsBldZ[b];
      const heatPeak = this.tsBldFloors[b] * params.tempIncreasePerFloor;
      const minCol = Math.max(0, Math.floor(((bx - safeBldR + half) / this.tsWorldSize) * denom));
      const maxCol = Math.min(dim - 1, Math.floor(((bx + safeBldR + half) / this.tsWorldSize) * denom) + 1);
      const minRow = Math.max(0, Math.floor(((bz - safeBldR + half) / this.tsWorldSize) * denom));
      const maxRow = Math.min(dim - 1, Math.floor(((bz + safeBldR + half) / this.tsWorldSize) * denom) + 1);
      for (let r = minRow; r <= maxRow; r++) {
        const wz = -half + r * invDenom * this.tsWorldSize;
        const dz = wz - bz;
        const dzSq = dz * dz;
        if (dzSq > safeBldRSq) continue;
        const rowBase = r * dim;
        for (let c = minCol; c <= maxCol; c++) {
          const wx = -half + c * invDenom * this.tsWorldSize;
          const dx = wx - bx;
          const dSq = dx * dx + dzSq;
          if (dSq <= safeBldRSq) {
            this.tsThermalHeat[rowBase + c] += heatPeak * (1.0 - Math.sqrt(dSq) / safeBldR);
          }
        }
      }
    }

    for (let t = 0; t < this.tsTreeCount; t++) {
      const tx = this.tsTreeX[t];
      const tz = this.tsTreeZ[t];
      const minCol = Math.max(0, Math.floor(((tx - safeTreeR + half) / this.tsWorldSize) * denom));
      const maxCol = Math.min(dim - 1, Math.floor(((tx + safeTreeR + half) / this.tsWorldSize) * denom) + 1);
      const minRow = Math.max(0, Math.floor(((tz - safeTreeR + half) / this.tsWorldSize) * denom));
      const maxRow = Math.min(dim - 1, Math.floor(((tz + safeTreeR + half) / this.tsWorldSize) * denom) + 1);
      for (let r = minRow; r <= maxRow; r++) {
        const wz = -half + r * invDenom * this.tsWorldSize;
        const dz = wz - tz;
        const dzSq = dz * dz;
        if (dzSq > safeTreeRSq) continue;
        const rowBase = r * dim;
        for (let c = minCol; c <= maxCol; c++) {
          const wx = -half + c * invDenom * this.tsWorldSize;
          const dx = wx - tx;
          const dSq = dx * dx + dzSq;
          if (dSq <= safeTreeRSq) {
            this.tsThermalCool[rowBase + c] += params.coolingPerTree * (1.0 - Math.sqrt(dSq) / safeTreeR);
          }
        }
      }
    }

    for (let rv = 0; rv < this.tsRiverCount; rv++) {
      const rx = this.tsRiverX[rv];
      const rz = this.tsRiverZ[rv];
      const minCol = Math.max(0, Math.floor(((rx - safeRiverR + half) / this.tsWorldSize) * denom));
      const maxCol = Math.min(dim - 1, Math.floor(((rx + safeRiverR + half) / this.tsWorldSize) * denom) + 1);
      const minRow = Math.max(0, Math.floor(((rz - safeRiverR + half) / this.tsWorldSize) * denom));
      const maxRow = Math.min(dim - 1, Math.floor(((rz + safeRiverR + half) / this.tsWorldSize) * denom) + 1);
      for (let r = minRow; r <= maxRow; r++) {
        const wz = -half + r * invDenom * this.tsWorldSize;
        const dz = wz - rz;
        const dzSq = dz * dz;
        if (dzSq > safeRiverRSq) continue;
        const rowBase = r * dim;
        for (let c = minCol; c <= maxCol; c++) {
          const wx = -half + c * invDenom * this.tsWorldSize;
          const dx = wx - rx;
          const dSq = dx * dx + dzSq;
          const idx = rowBase + c;
          if (dSq < this.tsThermalNext[idx]) {
            this.tsThermalNext[idx] = dSq;
          }
        }
      }
    }

    const invRiverR = 1.0 / safeRiverR;
    for (let i = 0; i < n; i++) {
      const rDistSq = this.tsThermalNext[i];
      const riverCool = rDistSq <= safeRiverRSq ? params.coolingPerRiver * (1.0 - Math.sqrt(rDistSq) * invRiverR) : 0;
      const floodCool = coupleFlood !== 0 && this.tsDepth[i] > 0.02 ? Math.min(0.6, this.tsDepth[i] * 1.5) : 0;
      this.tsThermalTemp[i] = params.baselineTempC + this.tsThermalHeat[i] - this.tsThermalCool[i] - riverCool - floodCool;
    }

    const steps = Math.max(0, Math.min(8, diffusionSteps | 0));
    const alpha = 0.14;
    const advX = clampNum(windX * 0.03, -0.16, 0.16);
    const advZ = clampNum(windZ * 0.03, -0.16, 0.16);
    const wCenter = 1.0 - 4.0 * alpha - Math.abs(advX) - Math.abs(advZ);
    const wLeft = alpha + Math.max(0, advX);
    const wRight = alpha + Math.max(0, -advX);
    const wTop = alpha + Math.max(0, advZ);
    const wBottom = alpha + Math.max(0, -advZ);

    for (let s = 0; s < steps; s++) {
      for (let c = 0; c < dim; c++) {
        this.tsThermalNext[c] = this.tsThermalTemp[c];
        this.tsThermalNext[(dim - 1) * dim + c] = this.tsThermalTemp[(dim - 1) * dim + c];
      }
      for (let r = 1; r < dim - 1; r++) {
        const rowBase = r * dim;
        this.tsThermalNext[rowBase] = this.tsThermalTemp[rowBase];
        this.tsThermalNext[rowBase + dim - 1] = this.tsThermalTemp[rowBase + dim - 1];
        for (let c = 1; c < dim - 1; c++) {
          const idx = rowBase + c;
          this.tsThermalNext[idx] =
            wCenter * this.tsThermalTemp[idx] +
            wLeft * this.tsThermalTemp[idx - 1] +
            wRight * this.tsThermalTemp[idx + 1] +
            wTop * this.tsThermalTemp[idx - dim] +
            wBottom * this.tsThermalTemp[idx + dim];
        }
      }
      this.tsThermalTemp.set(this.tsThermalNext.subarray(0, n), 0);
    }

    let sumT = 0;
    let minT = 1e9;
    let maxT = -1e9;
    let hotspots = 0;
    let coolCells = 0;
    for (let i = 0; i < n; i++) {
      const t = this.tsThermalTemp[i];
      sumT += t;
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
      if (t > 29.0) hotspots++;
      else if (t <= 27.5) coolCells++;
      this.tsThermalGrass[i] = classifyClimateGrassHex(t);
    }

    this.tsMeanTempC = n > 0 ? sumT / n : params.baselineTempC;
    this.tsMinTempC = n > 0 ? minT : params.baselineTempC;
    this.tsMaxTempC = n > 0 ? maxT : params.baselineTempC;
    this.tsHotspotCells = hotspots;
    this.tsCoolCells = coolCells;
    return this.getThermalMetrics();
  }

  public getThermalMetrics(): ClimateThermalMetrics {
    const core = this.resolveCore();
    if (core && core.exports.climate_out_mean_temp) {
      const ex = core.exports;
      return {
        gridDim: ex.climate_grid_dim!(),
        worldSize: ex.climate_world_size!(),
        meanTempC: ex.climate_out_mean_temp!(),
        minTempC: ex.climate_out_min_temp!(),
        maxTempC: ex.climate_out_max_temp!(),
        hotspotCellCount: ex.climate_out_hotspot_cells!(),
        coolCellCount: ex.climate_out_cool_cells!(),
      };
    }
    return {
      gridDim: this.tsGridDim,
      worldSize: this.tsWorldSize,
      meanTempC: this.tsMeanTempC,
      minTempC: this.tsMinTempC,
      maxTempC: this.tsMaxTempC,
      hotspotCellCount: this.tsHotspotCells,
      coolCellCount: this.tsCoolCells,
    };
  }

  public getThermalTempView(): Float32Array {
    const core = this.resolveCore();
    if (core && core.exports.climate_thermal_temp_ptr) {
      return core.f32View(core.exports.climate_thermal_temp_ptr(), core.exports.climate_cell_count!());
    }
    return this.tsThermalTemp.subarray(0, this.tsCellCount);
  }

  public getThermalGrassHexView(): Uint32Array {
    const core = this.resolveCore();
    if (core && core.exports.climate_thermal_grass_hex_ptr) {
      return core.u32View(core.exports.climate_thermal_grass_hex_ptr(), core.exports.climate_cell_count!());
    }
    return this.tsThermalGrass.subarray(0, this.tsCellCount);
  }

  public sampleThermalTempAt(worldX: number, worldZ: number): number {
    const core = this.resolveCore();
    if (core && core.exports.climate_sample_thermal_temp) {
      return core.exports.climate_sample_thermal_temp(worldX, worldZ);
    }
    return this.bilinearSampleTs(this.tsThermalTemp, worldX, worldZ);
  }

  public evaluateThermalQueries(
    queryX: ArrayLike<number>,
    queryZ: ArrayLike<number>,
    params: ClimateThermalParams
  ): ClimateThermalQueryResult {
    const n = Math.max(0, Math.min(CLIMATE_MAX_QUERIES, Math.min(queryX.length, queryZ.length)));
    const core = this.resolveCore();
    if (core && core.exports.climate_eval_thermal_queries) {
      const ex = core.exports;
      const qx = core.f32View(ex.climate_query_x_ptr!(), n);
      const qz = core.f32View(ex.climate_query_z_ptr!(), n);
      for (let i = 0; i < n; i++) {
        qx[i] = queryX[i];
        qz[i] = queryZ[i];
      }
      ex.climate_eval_thermal_queries!(
        n,
        params.baselineTempC,
        params.tempIncreasePerFloor,
        params.coolingPerTree,
        params.coolingPerRiver,
        params.buildingInfluenceRadius,
        params.treeInfluenceRadius,
        params.riverInfluenceRadius
      );
      return {
        count: n,
        tempC: core.f32View(ex.climate_out_query_temp_ptr!(), n),
        grassHex: core.u32View(ex.climate_out_query_grass_ptr!(), n),
      };
    }

    const safeBldR = Math.max(0.1, params.buildingInfluenceRadius);
    const safeTreeR = Math.max(0.1, params.treeInfluenceRadius);
    const safeRiverR = Math.max(0.1, params.riverInfluenceRadius);
    const safeBldRSq = safeBldR * safeBldR;
    const safeTreeRSq = safeTreeR * safeTreeR;
    const safeRiverRSq = safeRiverR * safeRiverR;

    for (let q = 0; q < n; q++) {
      const qx = queryX[q];
      const qz = queryZ[q];
      let temp = params.baselineTempC;

      for (let b = 0; b < this.tsBldCount; b++) {
        const dx = this.tsBldX[b] - qx;
        const dz = this.tsBldZ[b] - qz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= safeBldRSq) {
          temp += this.tsBldFloors[b] * params.tempIncreasePerFloor * (1.0 - Math.sqrt(dSq) / safeBldR);
        }
      }

      for (let t = 0; t < this.tsTreeCount; t++) {
        const dx = this.tsTreeX[t] - qx;
        const dz = this.tsTreeZ[t] - qz;
        const dSq = dx * dx + dz * dz;
        if (dSq <= safeTreeRSq) {
          temp -= params.coolingPerTree * (1.0 - Math.sqrt(dSq) / safeTreeR);
        }
      }

      let nearestRiverSq = safeRiverRSq + 1.0;
      for (let rv = 0; rv < this.tsRiverCount; rv++) {
        const dx = this.tsRiverX[rv] - qx;
        const dz = this.tsRiverZ[rv] - qz;
        const dSq = dx * dx + dz * dz;
        if (dSq < nearestRiverSq) nearestRiverSq = dSq;
      }
      if (nearestRiverSq <= safeRiverRSq) {
        temp -= params.coolingPerRiver * (1.0 - Math.sqrt(nearestRiverSq) / safeRiverR);
      }

      this.tsOutQueryTemp[q] = temp;
      this.tsOutQueryGrass[q] = classifyClimateGrassHex(temp);
    }

    return {
      count: n,
      tempC: this.tsOutQueryTemp.subarray(0, n),
      grassHex: this.tsOutQueryGrass.subarray(0, n),
    };
  }
}
