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
}
