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
  traffic_signal_clock(): number;
  traffic_node_signal_ptr(): number;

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

export class WasmCoreBridge {
  private static compiledModule: WebAssembly.Module | null = null;
  private static sharedInstance: WasmCoreInstance | null = null;
  private static initPromise: Promise<boolean> | null = null;
  private static defaultUrl: string = '/wasm/arscity_core.wasm';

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
  public static initFromBytes(bytes: Uint8Array | ArrayBuffer): boolean {
    try {
      const mod = new WebAssembly.Module(bytes as BufferSource);
      this.compiledModule = mod;
      this.sharedInstance = new WasmCoreInstance(mod);
      return true;
    } catch {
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
  }
}
