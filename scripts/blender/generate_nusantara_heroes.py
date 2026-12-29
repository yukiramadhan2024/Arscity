"""
Arscity v11.0 — Blender 4.2 Procedural Hero Landmark Generator (.GLB + Draco)
=============================================================================
Authors 4 museum-grade, Draco-compressed Nusantara architectural hero assets
in metric scale (1 unit = 1m) with pivot strictly grounded at min.y = 0 (Z = 0
in Blender prior to Y-up glTF export):

  1. public/models/props/tugu_nusantara.glb
  2. public/models/props/gapura_nusantara.glb
  3. public/models/props/kios_angkringan.glb
  4. public/models/props/ornate_street_lamp.glb

Usage (headless):
  "C:\\Program Files\\Blender Foundation\\Blender 4.2\\blender.exe" --background --python scripts/blender/generate_nusantara_heroes.py
"""

import math
import os
import sys
import bpy
import bmesh
import mathutils


ROOT_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
OUT_DIR = os.path.join(ROOT_DIR, "public", "models", "props")


def clear_scene():
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1.0


def make_pbr_material(
    name,
    base_color,
    roughness=0.80,
    metallic=0.0,
    emission_color=None,
    emission_strength=0.0,
):
    mat = bpy.data.materials.new(name=name)
    mat.use_nodes = True
    nodes = mat.node_tree.nodes
    bsdf = nodes.get("Principled BSDF")
    if bsdf is None:
        bsdf = nodes.new(type="ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (
        base_color[0],
        base_color[1],
        base_color[2],
        1.0,
    )
    bsdf.inputs["Roughness"].default_value = float(roughness)
    bsdf.inputs["Metallic"].default_value = float(metallic)
    if emission_color is not None and emission_strength > 0.0:
        if "Emission Color" in bsdf.inputs:
            bsdf.inputs["Emission Color"].default_value = (
                emission_color[0],
                emission_color[1],
                emission_color[2],
                1.0,
            )
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = float(emission_strength)
    return mat


def create_mesh_object(name, bm, material, smooth=False):
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces)
    mesh = bpy.data.meshes.new(name)
    bm.to_mesh(mesh)
    bm.free()

    if smooth:
        for poly in mesh.polygons:
            poly.use_smooth = True

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    if material is not None:
        obj.data.materials.append(material)
    return obj


def add_beveled_box(bm, size_x, size_y, size_z, center=(0, 0, 0), bevel_width=0.025, segments=2, rot_z=0.0):
    mat = mathutils.Matrix.Translation(center) @ mathutils.Matrix.Rotation(rot_z, 4, "Z")
    scale_mat = mathutils.Matrix.Diagonal((size_x, size_y, size_z, 1.0))
    ret = bmesh.ops.create_cube(bm, size=1.0, matrix=mat @ scale_mat)
    verts = ret["verts"]
    edges = list({e for v in verts for e in v.link_edges})
    if bevel_width > 0.0 and len(edges) > 0:
        bmesh.ops.bevel(
            bm,
            geom=edges,
            offset=bevel_width,
            segments=segments,
            affect="EDGES",
            clamp_overlap=True,
        )
    return verts


def add_cylinder(bm, r_bot, r_top, height, segs=16, center=(0, 0, 0), rot_euler=(0, 0, 0)):
    rot_m = mathutils.Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    mat = mathutils.Matrix.Translation(center) @ rot_m
    ret = bmesh.ops.create_cone(
        bm,
        cap_ends=True,
        cap_tris=False,
        segments=segs,
        radius1=r_bot,
        radius2=r_top,
        depth=height,
        matrix=mat,
    )
    return ret["verts"]


def add_uv_sphere(bm, radius, segs=16, rings=10, center=(0, 0, 0), scale=(1, 1, 1)):
    mat = mathutils.Matrix.Translation(center) @ mathutils.Matrix.Diagonal((scale[0], scale[1], scale[2], 1.0))
    ret = bmesh.ops.create_uvsphere(
        bm,
        u_segments=segs,
        v_segments=rings,
        radius=radius,
        matrix=mat,
    )
    return ret["verts"]


def add_torus_ring(bm, major_r, minor_r, major_segs=24, minor_segs=10, center=(0, 0, 0), rot_euler=(0, 0, 0)):
    rot_m = mathutils.Euler(rot_euler, "XYZ").to_matrix().to_4x4()
    trans_m = mathutils.Matrix.Translation(center) @ rot_m
    ring_verts = []
    for i in range(major_segs):
        theta = (i / major_segs) * math.tau
        ct, st = math.cos(theta), math.sin(theta)
        loop = []
        for j in range(minor_segs):
            phi = (j / minor_segs) * math.tau
            cp, sp = math.cos(phi), math.sin(phi)
            r = major_r + minor_r * cp
            pt = trans_m @ mathutils.Vector((r * ct, r * st, minor_r * sp))
            loop.append(bm.verts.new(pt))
        ring_verts.append(loop)
    for i in range(major_segs):
        nxt = (i + 1) % major_segs
        for j in range(minor_segs):
            jn = (j + 1) % minor_segs
            bm.faces.new((ring_verts[i][j], ring_verts[nxt][j], ring_verts[nxt][jn], ring_verts[i][jn]))


def add_tube_along_points(bm, points, radius, segs=10):
    if len(points) < 2:
        return
    rings = []
    for idx, p in enumerate(points):
        p_vec = mathutils.Vector(p)
        if idx == 0:
            tangent = (mathutils.Vector(points[1]) - p_vec).normalized()
        elif idx == len(points) - 1:
            tangent = (p_vec - mathutils.Vector(points[-2])).normalized()
        else:
            tangent = (mathutils.Vector(points[idx + 1]) - mathutils.Vector(points[idx - 1])).normalized()
        up = mathutils.Vector((0, 0, 1)) if abs(tangent.z) < 0.92 else mathutils.Vector((1, 0, 0))
        side = tangent.cross(up).normalized()
        normal = side.cross(tangent).normalized()
        loop = []
        for s in range(segs):
            ang = (s / segs) * math.tau
            pt = p_vec + (side * math.cos(ang) + normal * math.sin(ang)) * radius
            loop.append(bm.verts.new(pt))
        rings.append(loop)
    for i in range(len(rings) - 1):
        for s in range(segs):
            sn = (s + 1) % segs
            bm.faces.new((rings[i][s], rings[i + 1][s], rings[i + 1][sn], rings[i][sn]))
    bm.faces.new(list(reversed(rings[0])))
    bm.faces.new(rings[-1])


def normalize_and_export(filename):
    bpy.context.view_layer.update()
    meshes = [o for o in bpy.context.scene.objects if o.type == "MESH"]
    if not meshes:
        raise RuntimeError(f"No meshes created for {filename}")

    bpy.ops.object.select_all(action="DESELECT")
    for obj in meshes:
        obj.select_set(True)
    bpy.context.view_layer.objects.active = meshes[0]
    bpy.ops.object.transform_apply(location=True, rotation=True, scale=True)

    # Compute world-space bounds across all vertices directly for exact min.z = 0
    min_x = min_y = min_z = float("inf")
    max_x = max_y = max_z = float("-inf")
    total_tris = 0
    for obj in meshes:
        mesh = obj.data
        mesh.calc_loop_triangles()
        total_tris += len(mesh.loop_triangles)
        for v in mesh.vertices:
            w = obj.matrix_world @ v.co
            min_x = min(min_x, w.x)
            max_x = max(max_x, w.x)
            min_y = min(min_y, w.y)
            max_y = max(max_y, w.y)
            min_z = min(min_z, w.z)
            max_z = max(max_z, w.z)

    cx = 0.5 * (min_x + max_x)
    cy = 0.5 * (min_y + max_y)
    shift = mathutils.Vector((-cx, -cy, -min_z))
    for obj in meshes:
        obj.location += shift
    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)

    # Re-verify strict grounding after shift
    post_min_z = min((obj.matrix_world @ v.co).z for obj in meshes for v in obj.data.vertices)
    post_max_z = max((obj.matrix_world @ v.co).z for obj in meshes for v in obj.data.vertices)
    span_x = max_x - min_x
    span_y = max_y - min_y
    span_z = post_max_z - post_min_z

    os.makedirs(OUT_DIR, exist_ok=True)
    out_path = os.path.join(OUT_DIR, filename)
    export_kwargs = {
        "filepath": out_path,
        "export_format": "GLB",
        "use_selection": True,
        "export_yup": True,
        "export_apply": True,
        "export_texcoords": True,
        "export_normals": True,
        "export_materials": "EXPORT",
        "export_draco_mesh_compression_enable": True,
        "export_draco_mesh_compression_level": 6,
        "export_draco_position_quantization": 14,
        "export_draco_normal_quantization": 10,
        "export_draco_texcoord_quantization": 12,
    }
    bpy.ops.export_scene.gltf(**export_kwargs)
    size_kb = os.path.getsize(out_path) / 1024.0
    print(
        f"[HeroGLB] {filename}: {size_kb:.1f} KB | ~{total_tris} tris | "
        f"dim=({span_x:.2f}m x {span_y:.2f}m x {span_z:.2f}m) | min_z={post_min_z:.5f}"
    )


# =============================================================================
# HERO 1: TUGU MONUMENTAL NUSANTARA (tugu_nusantara.glb) — ~12.5m tall
# =============================================================================
def build_tugu_nusantara():
    clear_scene()

    mat_andesite = make_pbr_material("CarvedAndesiteStone", (0.28, 0.29, 0.31), roughness=0.86, metallic=0.0)
    mat_stone_light = make_pbr_material("TrimStoneLimestone", (0.44, 0.43, 0.41), roughness=0.82, metallic=0.0)
    mat_white_shaft = make_pbr_material("IvoryMonumentPlaster", (0.93, 0.91, 0.86), roughness=0.72, metallic=0.0)
    mat_gold = make_pbr_material("RoyalGoldFinial_Metal", (0.86, 0.67, 0.22), roughness=0.26, metallic=0.88)
    mat_bronze = make_pbr_material("DarkBronzeFixture_Metal", (0.16, 0.14, 0.12), roughness=0.45, metallic=0.78)
    mat_uplight = make_pbr_material(
        "WarmLamp_UplightLens",
        (1.0, 0.86, 0.58),
        roughness=0.18,
        metallic=0.0,
        emission_color=(1.0, 0.78, 0.38),
        emission_strength=2.2,
    )

    # 1. Tiered carved stone pedestal
    bm_stone = bmesh.new()
    # Octagonal stepped terrace base
    add_cylinder(bm_stone, 3.05, 2.95, 0.32, segs=8, center=(0, 0, 0.16), rot_euler=(0, 0, math.pi / 8))
    add_cylinder(bm_stone, 2.65, 2.55, 0.36, segs=8, center=(0, 0, 0.50), rot_euler=(0, 0, math.pi / 8))
    # Main stepped square pedestal with beveled edges
    add_beveled_box(bm_stone, 3.30, 3.30, 0.52, center=(0, 0, 0.94), bevel_width=0.045, segments=2)
    add_beveled_box(bm_stone, 2.72, 2.72, 1.35, center=(0, 0, 1.87), bevel_width=0.04, segments=2)
    # Four corner carved pilasters on pedestal
    for sx in (-1.22, 1.22):
        for sy in (-1.22, 1.22):
            add_beveled_box(bm_stone, 0.42, 0.42, 1.50, center=(sx, sy, 1.88), bevel_width=0.03, segments=2)
            # Corner stone urn cap
            add_cylinder(bm_stone, 0.16, 0.22, 0.18, segs=8, center=(sx, sy, 2.74))
            add_uv_sphere(bm_stone, 0.16, segs=12, rings=8, center=(sx, sy, 2.90))
    # Recessed pedestal crown cornice
    add_beveled_box(bm_stone, 3.05, 3.05, 0.28, center=(0, 0, 2.66), bevel_width=0.035, segments=2)
    add_beveled_box(bm_stone, 2.38, 2.38, 0.34, center=(0, 0, 2.96), bevel_width=0.035, segments=2)
    create_mesh_object("Tugu_StonePedestal", bm_stone, mat_andesite)

    # 2. Carved stone relief trim plaques on 4 sides
    bm_trim = bmesh.new()
    for ang in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
        cx = math.cos(ang) * 1.37
        cy = math.sin(ang) * 1.37
        add_beveled_box(bm_trim, 0.10, 1.48, 0.92, center=(cx, cy, 1.88), bevel_width=0.02, segments=2, rot_z=ang)
    add_beveled_box(bm_trim, 2.50, 2.50, 0.14, center=(0, 0, 1.24), bevel_width=0.02, segments=2)
    create_mesh_object("Tugu_ReliefTrim", bm_trim, mat_stone_light)

    # 3. Beveled white-gold monument shaft (segmented tapered obelisk-pillar)
    bm_shaft = bmesh.new()
    # Lower square molded shaft base
    add_beveled_box(bm_shaft, 1.85, 1.85, 0.55, center=(0, 0, 3.40), bevel_width=0.05, segments=2)
    # Main tapered fluted shaft (built from layered beveled segments + octagonal flutes)
    add_cylinder(bm_shaft, 0.98, 0.66, 5.40, segs=8, center=(0, 0, 6.35), rot_euler=(0, 0, math.pi / 8))
    # 8 Vertical architectural flutes / ribs around the shaft
    for k in range(8):
        ang = (k / 8.0) * math.tau
        rx = math.cos(ang) * 0.80
        ry = math.sin(ang) * 0.80
        add_cylinder(bm_shaft, 0.11, 0.075, 5.10, segs=10, center=(rx, ry, 6.35))
    # Upper stepped capital / lantern collar
    add_beveled_box(bm_shaft, 1.52, 1.52, 0.28, center=(0, 0, 9.18), bevel_width=0.04, segments=2)
    add_beveled_box(bm_shaft, 1.72, 1.72, 0.22, center=(0, 0, 9.42), bevel_width=0.035, segments=2)
    add_cylinder(bm_shaft, 0.62, 0.44, 0.78, segs=12, center=(0, 0, 9.90))
    create_mesh_object("Tugu_WhiteShaft", bm_shaft, mat_white_shaft, smooth=True)

    # 4. Golden collars, royal medallions & lotus-flame finial spire
    bm_gold = bmesh.new()
    # Gold collar rings around monument shaft
    for z_ring, r_ring in ((3.72, 0.99), (5.55, 0.89), (7.45, 0.78), (9.02, 0.72)):
        add_torus_ring(bm_gold, r_ring, 0.055, major_segs=24, minor_segs=10, center=(0, 0, z_ring))
    # 4 cardinal golden emblems on pedestal & upper shaft
    for ang in (0.0, math.pi * 0.5, math.pi, math.pi * 1.5):
        add_beveled_box(
            bm_gold,
            0.08,
            0.78,
            0.48,
            center=(math.cos(ang) * 1.41, math.sin(ang) * 1.41, 1.88),
            bevel_width=0.015,
            segments=2,
            rot_z=ang,
        )
        add_beveled_box(
            bm_gold,
            0.09,
            0.34,
            0.86,
            center=(math.cos(ang) * 0.84, math.sin(ang) * 0.84, 6.45),
            bevel_width=0.015,
            segments=2,
            rot_z=ang,
        )
    # Sculpted golden lotus-flame crown finial (Z = 10.28 -> 12.50m)
    add_cylinder(bm_gold, 0.48, 0.62, 0.26, segs=16, center=(0, 0, 10.40))
    add_uv_sphere(bm_gold, 0.46, segs=20, rings=12, center=(0, 0, 10.78), scale=(1.0, 1.0, 1.25))
    add_torus_ring(bm_gold, 0.34, 0.06, major_segs=20, minor_segs=10, center=(0, 0, 11.24))
    # Twisted/layered flame finial spire
    add_cylinder(bm_gold, 0.26, 0.02, 1.24, segs=16, center=(0, 0, 11.88))
    add_uv_sphere(bm_gold, 0.14, segs=14, rings=10, center=(0, 0, 11.55), scale=(1.0, 1.0, 1.35))
    create_mesh_object("Tugu_GoldFinial", bm_gold, mat_gold, smooth=True)

    # 5. Four corner bronze uplight housings & warm glass uplight lenses
    bm_bronze = bmesh.new()
    bm_lamp = bmesh.new()
    for ang_deg in (45, 135, 225, 315):
        ang = math.radians(ang_deg)
        lx = math.cos(ang) * 2.15
        ly = math.sin(ang) * 2.15
        add_cylinder(bm_bronze, 0.18, 0.15, 0.32, segs=12, center=(lx, ly, 0.84))
        add_cylinder(bm_lamp, 0.13, 0.13, 0.06, segs=12, center=(lx, ly, 1.01))
        # Upper lantern warm ring glow under gold finial
        ux = math.cos(ang) * 0.56
        uy = math.sin(ang) * 0.56
        add_uv_sphere(bm_lamp, 0.10, segs=10, rings=8, center=(ux, uy, 9.76))
    create_mesh_object("Tugu_UplightHousings", bm_bronze, mat_bronze, smooth=True)
    create_mesh_object("WarmLamp_TuguUplights", bm_lamp, mat_uplight, smooth=True)

    normalize_and_export("tugu_nusantara.glb")


# =============================================================================
# HERO 2: GAPURA NUSANTARA / MALIOBORO (gapura_nusantara.glb) — ~7.4m tall
# =============================================================================
def build_gapura_nusantara():
    clear_scene()

    mat_stone = make_pbr_material("GapuraAndesiteStone", (0.31, 0.31, 0.33), roughness=0.86, metallic=0.0)
    mat_brick = make_pbr_material("GapuraTerracottaBrick", (0.58, 0.25, 0.16), roughness=0.84, metallic=0.0)
    mat_teak = make_pbr_material("GapuraCarvedTeak", (0.28, 0.16, 0.09), roughness=0.72, metallic=0.0)
    mat_roof = make_pbr_material("GapuraClayRoofTile", (0.54, 0.21, 0.12), roughness=0.78, metallic=0.0)
    mat_gold = make_pbr_material("GapuraGoldAccent_Metal", (0.85, 0.66, 0.22), roughness=0.28, metallic=0.86)
    mat_sign = make_pbr_material("GapuraSignboardNavy_Metal", (0.05, 0.16, 0.32), roughness=0.35, metallic=0.55)
    mat_lamp = make_pbr_material(
        "WarmLamp_GapuraLantern",
        (1.0, 0.88, 0.62),
        roughness=0.20,
        metallic=0.0,
        emission_color=(1.0, 0.76, 0.34),
        emission_strength=2.4,
    )

    # Clear pedestrian archway span ~4.8m between pillar inner faces (pillar centers at x = +/- 3.25)
    bm_stone = bmesh.new()
    bm_brick = bmesh.new()
    bm_teak = bmesh.new()
    bm_roof = bmesh.new()
    bm_gold = bmesh.new()
    bm_sign = bmesh.new()
    bm_lamp = bmesh.new()

    for sx in (-3.25, 3.25):
        # Tiered stone plinth & pillar shaft
        add_beveled_box(bm_stone, 1.95, 1.95, 0.42, center=(sx, 0, 0.21), bevel_width=0.04, segments=2)
        add_beveled_box(bm_stone, 1.65, 1.65, 0.52, center=(sx, 0, 0.68), bevel_width=0.04, segments=2)
        # Main terracotta brick shaft
        add_beveled_box(bm_brick, 1.32, 1.32, 3.15, center=(sx, 0, 2.50), bevel_width=0.035, segments=2)
        # Carved andesite stone belt bands & corner buttresses
        for bz in (1.15, 2.50, 3.85):
            add_beveled_box(bm_stone, 1.50, 1.50, 0.22, center=(sx, 0, bz), bevel_width=0.03, segments=2)
        # Corbelled capital crown
        add_beveled_box(bm_stone, 1.72, 1.72, 0.28, center=(sx, 0, 4.22), bevel_width=0.035, segments=2)
        add_beveled_box(bm_stone, 1.92, 1.84, 0.24, center=(sx, 0, 4.48), bevel_width=0.035, segments=2)

        # Twin decorative brass/gold relief medallions on pillar front & back
        for fy in (-0.70, 0.70):
            add_beveled_box(bm_gold, 0.56, 0.08, 0.92, center=(sx, fy, 2.50), bevel_width=0.015, segments=2)

        # Hanging heritage lantern on inner pillar face
        inner_x = sx + (-0.82 if sx > 0 else 0.82)
        add_beveled_box(bm_teak, 0.42, 0.10, 0.10, center=(sx + (-0.68 if sx > 0 else 0.68), 0, 3.55), bevel_width=0.015)
        add_cylinder(bm_gold, 0.18, 0.06, 0.14, segs=6, center=(inner_x, 0, 3.40))
        add_cylinder(bm_lamp, 0.14, 0.16, 0.34, segs=6, center=(inner_x, 0, 3.16))
        add_cylinder(bm_gold, 0.06, 0.14, 0.10, segs=6, center=(inner_x, 0, 2.94))

    # Graceful arched gateway beam & teak lintel assembly
    add_beveled_box(bm_teak, 8.20, 1.25, 0.42, center=(0, 0, 4.78), bevel_width=0.04, segments=2)
    add_beveled_box(bm_stone, 8.55, 1.48, 0.26, center=(0, 0, 5.12), bevel_width=0.03, segments=2)
    # Sculpted curved stone archway under the lintel (segmented arch)
    arch_segs = 12
    for i in range(arch_segs):
        t0 = i / arch_segs
        t1 = (i + 1) / arch_segs
        tm = 0.5 * (t0 + t1)
        ang = math.pi * tm
        ax = -math.cos(ang) * 2.48
        az = 3.52 + math.sin(ang) * 1.12
        slope = math.atan2(math.cos(ang) * 1.12, math.sin(ang) * 2.48)
        seg_w = 0.72
        rot_m = mathutils.Matrix.Translation((ax, 0, az)) @ mathutils.Matrix.Rotation(-slope, 4, "Y")
        scale_m = mathutils.Matrix.Diagonal((seg_w, 0.96, 0.26, 1.0))
        bmesh.ops.create_cube(bm_stone, size=1.0, matrix=rot_m @ scale_m)

    # District signboard framed in royal gold trim on both front and back faces
    add_beveled_box(bm_gold, 3.74, 1.34, 0.88, center=(0, 0, 4.86), bevel_width=0.03, segments=2)
    add_beveled_box(bm_sign, 3.52, 1.40, 0.68, center=(0, 0, 4.86), bevel_width=0.02, segments=2)
    # Decorative gold lettering bars / filigree emblem on signboard faces
    for fy in (-0.72, 0.72):
        add_beveled_box(bm_gold, 2.60, 0.04, 0.12, center=(0, fy, 4.96), bevel_width=0.008)
        add_beveled_box(bm_gold, 1.75, 0.04, 0.08, center=(0, fy, 4.74), bevel_width=0.008)

    # Traditional multi-tiered Javanese Tajug roof crown
    # Lower flared limasan-tajug roof tier (4-sided frustum)
    add_cylinder(bm_roof, 4.85, 2.85, 0.92, segs=4, center=(0, 0, 5.68), rot_euler=(0, 0, math.pi / 4))
    # Carved wooden fascia & ridge collar between tiers
    add_beveled_box(bm_teak, 4.10, 2.45, 0.26, center=(0, 0, 6.18), bevel_width=0.03)
    # Upper steep Tajug pyramid crown
    add_cylinder(bm_roof, 2.65, 0.14, 0.98, segs=4, center=(0, 0, 6.76), rot_euler=(0, 0, math.pi / 4))
    # Golden Mastaka crown finial at peak (Z -> 7.40m)
    add_cylinder(bm_gold, 0.22, 0.12, 0.18, segs=12, center=(0, 0, 7.26))
    add_uv_sphere(bm_gold, 0.16, segs=14, rings=10, center=(0, 0, 7.42), scale=(1.0, 1.0, 1.35))
    add_cylinder(bm_gold, 0.08, 0.015, 0.34, segs=10, center=(0, 0, 7.66))

    create_mesh_object("Gapura_StonePillars", bm_stone, mat_stone)
    create_mesh_object("Gapura_BrickCore", bm_brick, mat_brick)
    create_mesh_object("Gapura_TeakBeams", bm_teak, mat_teak)
    create_mesh_object("Gapura_TajugRoof", bm_roof, mat_roof)
    create_mesh_object("Gapura_GoldOrnaments", bm_gold, mat_gold, smooth=True)
    create_mesh_object("Gapura_SignboardPlate", bm_sign, mat_sign)
    create_mesh_object("WarmLamp_GapuraLanterns", bm_lamp, mat_lamp, smooth=True)

    normalize_and_export("gapura_nusantara.glb")


# =============================================================================
# HERO 3: KIOS KOPI & GEROBAK ANGKRINGAN DETAIL (kios_angkringan.glb) — ~4.2m
# =============================================================================
def build_kios_angkringan():
    clear_scene()

    mat_teak = make_pbr_material("AngkringanTeakWood", (0.36, 0.21, 0.11), roughness=0.76, metallic=0.0)
    mat_bamboo = make_pbr_material("AngkringanBamboo", (0.64, 0.51, 0.28), roughness=0.78, metallic=0.0)
    mat_tarp = make_pbr_material("AngkringanCanvasTarp", (0.14, 0.28, 0.48), roughness=0.85, metallic=0.0)
    mat_tarp_trim = make_pbr_material("AngkringanTarpAccent", (0.84, 0.36, 0.28), roughness=0.82, metallic=0.0)
    mat_iron = make_pbr_material("AngkringanDarkIron_Metal", (0.12, 0.13, 0.15), roughness=0.48, metallic=0.75)
    mat_copper = make_pbr_material("AngkringanKettleCopper_Metal", (0.76, 0.44, 0.24), roughness=0.28, metallic=0.88)
    mat_ceramic = make_pbr_material("AngkringanCeramicWares", (0.90, 0.87, 0.80), roughness=0.32, metallic=0.0)
    mat_lamp = make_pbr_material(
        "WarmLamp_HangingLantern",
        (1.0, 0.87, 0.60),
        roughness=0.18,
        metallic=0.0,
        emission_color=(1.0, 0.72, 0.30),
        emission_strength=2.8,
    )

    bm_teak = bmesh.new()
    bm_bamboo = bmesh.new()
    bm_tarp = bmesh.new()
    bm_tarp_trim = bmesh.new()
    bm_iron = bmesh.new()
    bm_copper = bmesh.new()
    bm_ceramic = bmesh.new()
    bm_lamp = bmesh.new()

    # --- A. Gerobak Angkringan Cart (centered around x = -0.35, y = 0.0) ---
    cx = -0.35
    # Main wooden cabinet body & slatted lower storage
    add_beveled_box(bm_teak, 2.05, 0.92, 0.68, center=(cx, 0.0, 0.78), bevel_width=0.025, segments=2)
    # Extended serving counter tabletop
    add_beveled_box(bm_teak, 2.25, 1.12, 0.07, center=(cx, 0.0, 1.14), bevel_width=0.015, segments=2)
    # Recessed upper display frame + back shelving for nasi kucing & gorengan
    add_beveled_box(bm_teak, 1.96, 0.14, 0.92, center=(cx, -0.44, 1.62), bevel_width=0.015)
    add_beveled_box(bm_teak, 1.96, 0.32, 0.05, center=(cx, -0.30, 1.62), bevel_width=0.01)
    # Cart corner vertical posts supporting roof canopy
    for px in (cx - 0.98, cx + 0.98):
        for py in (-0.46, 0.46):
            add_beveled_box(bm_teak, 0.075, 0.075, 1.38, center=(px, py, 1.78), bevel_width=0.01)
    # Pull handles extending on +X end of cart
    for py in (-0.34, 0.34):
        add_beveled_box(bm_teak, 0.62, 0.055, 0.055, center=(cx + 1.32, py, 0.84), bevel_width=0.01)
    # Support stand legs on +X end
    for py in (-0.36, 0.36):
        add_beveled_box(bm_teak, 0.065, 0.065, 0.44, center=(cx + 0.82, py, 0.22), bevel_width=0.01)

    # Twin spoked cart wheels (diameter ~0.88m, grounded at Z = 0)
    wheel_r = 0.44
    for wy in (-0.54, 0.54):
        add_torus_ring(bm_iron, wheel_r - 0.03, 0.032, major_segs=20, minor_segs=8, center=(cx - 0.38, wy, wheel_r), rot_euler=(math.pi / 2, 0, 0))
        add_cylinder(bm_iron, 0.065, 0.065, 0.10, segs=12, center=(cx - 0.38, wy, wheel_r), rot_euler=(math.pi / 2, 0, 0))
        for sp in range(8):
            ang = (sp / 8.0) * math.tau
            add_cylinder(
                bm_teak,
                0.018,
                0.018,
                wheel_r * 1.85,
                segs=6,
                center=(cx - 0.38, wy, wheel_r),
                rot_euler=(0, ang, 0),
            )
    # Axle bar
    add_cylinder(bm_iron, 0.03, 0.03, 1.18, segs=10, center=(cx - 0.38, 0.0, wheel_r), rot_euler=(math.pi / 2, 0, 0))

    # --- B. Charcoal Stove (Anglo), Copper/Brass Kettles (Ceret), & Wares ---
    # Clay/iron Anglo stove pot on right counter
    add_cylinder(bm_iron, 0.19, 0.22, 0.30, segs=14, center=(cx + 0.62, 0.05, 1.31))
    # 3 Brass/Copper Kettles (Ceret) with lid knobs & curved spouts
    for kx, ky, kz, ks in (
        (cx + 0.62, 0.05, 1.56, 1.0),
        (cx + 0.32, -0.10, 1.29, 0.90),
        (cx + 0.88, -0.14, 1.28, 0.82),
    ):
        add_cylinder(bm_copper, 0.14 * ks, 0.11 * ks, 0.22 * ks, segs=14, center=(kx, ky, kz))
        add_uv_sphere(bm_copper, 0.03 * ks, segs=10, rings=6, center=(kx, ky, kz + 0.13 * ks))
        add_tube_along_points(
            bm_copper,
            [(kx + 0.10 * ks, ky, kz - 0.04 * ks), (kx + 0.19 * ks, ky, kz + 0.04 * ks), (kx + 0.22 * ks, ky, kz + 0.10 * ks)],
            0.018 * ks,
            segs=8,
        )
    # Woven bamboo food trays (Tampah) & ceramic glass jars
    for tx in (cx - 0.58, cx - 0.12):
        add_cylinder(bm_bamboo, 0.23, 0.26, 0.045, segs=16, center=(tx, 0.08, 1.20))
    for jx in (cx - 0.72, cx - 0.42, cx - 0.12, cx + 0.12):
        add_cylinder(bm_ceramic, 0.075, 0.08, 0.19, segs=12, center=(jx, -0.28, 1.74))
        add_cylinder(bm_copper, 0.082, 0.078, 0.03, segs=12, center=(jx, -0.28, 1.85))

    # --- C. Pitched Canopy Tarp & Bamboo Structure ---
    # Extended kiosk canopy shade shelter (covers cart + guest bench seating!)
    for px in (-1.90, 1.85):
        for py in (-0.98, 1.18):
            h_post = 2.38 if py < 0 else 2.22
            add_cylinder(bm_bamboo, 0.042, 0.038, h_post, segs=10, center=(px, py, h_post * 0.5))
    # Ridge & purlin poles
    add_cylinder(bm_bamboo, 0.038, 0.038, 4.05, segs=10, center=(0.0, 0.08, 2.66), rot_euler=(0, math.pi / 2, 0))
    add_cylinder(bm_bamboo, 0.032, 0.032, 4.05, segs=10, center=(0.0, -0.98, 2.36), rot_euler=(0, math.pi / 2, 0))
    add_cylinder(bm_bamboo, 0.032, 0.032, 4.05, segs=10, center=(0.0, 1.18, 2.20), rot_euler=(0, math.pi / 2, 0))

    # Sloped two-plane canvas canopy tarp with scalloped valance trim
    roof_front = mathutils.Matrix.Translation((0.0, 0.65, 2.44)) @ mathutils.Matrix.Rotation(-0.36, 4, "X")
    bmesh.ops.create_cube(bm_tarp, size=1.0, matrix=roof_front @ mathutils.Matrix.Diagonal((4.16, 1.42, 0.045, 1.0)))
    roof_back = mathutils.Matrix.Translation((0.0, -0.48, 2.52)) @ mathutils.Matrix.Rotation(0.28, 4, "X")
    bmesh.ops.create_cube(bm_tarp, size=1.0, matrix=roof_back @ mathutils.Matrix.Diagonal((4.16, 1.32, 0.045, 1.0)))
    # Terracotta accent stripe & awning valance along front edge
    add_beveled_box(bm_tarp_trim, 4.18, 0.05, 0.24, center=(0.0, 1.28, 2.08), bevel_width=0.01)
    add_beveled_box(bm_tarp_trim, 4.18, 0.05, 0.20, center=(0.0, -1.08, 2.25), bevel_width=0.01)

    # --- D. Guest Bench Seating (Bangku Panjang) & Stool ---
    # Front long slatted teak bench facing the cart counter
    add_beveled_box(bm_teak, 2.35, 0.36, 0.055, center=(-0.22, 0.96, 0.46), bevel_width=0.012)
    for lx in (-1.22, 0.0, 0.78):
        add_beveled_box(bm_teak, 0.06, 0.32, 0.44, center=(lx, 0.96, 0.22), bevel_width=0.008)
    add_beveled_box(bm_teak, 2.15, 0.045, 0.05, center=(-0.22, 0.96, 0.16), bevel_width=0.008)
    # Side coffee stool + small low wooden side table
    add_beveled_box(bm_teak, 0.56, 0.46, 0.05, center=(1.32, 0.46, 0.58), bevel_width=0.01)
    for lx in (1.09, 1.55):
        for ly in (0.28, 0.64):
            add_beveled_box(bm_teak, 0.045, 0.045, 0.56, center=(lx, ly, 0.28), bevel_width=0.006)
    # Warm coffee mugs on side table
    for mx in (1.22, 1.42):
        add_cylinder(bm_ceramic, 0.042, 0.046, 0.095, segs=12, center=(mx, 0.46, 0.655))

    # --- E. Warm 2700K Hanging Lanterns under Canopy Ridge (hung clearly below 1.96m front valance) ---
    for lx in (-0.55, 0.95):
        add_cylinder(bm_iron, 0.012, 0.012, 0.62, segs=8, center=(lx, 0.34, 2.30))
        add_cylinder(bm_iron, 0.19, 0.055, 0.11, segs=12, center=(lx, 0.34, 1.96))
        add_uv_sphere(bm_lamp, 0.125, segs=14, rings=10, center=(lx, 0.34, 1.80), scale=(1.0, 1.0, 1.25))
        add_torus_ring(bm_iron, 0.12, 0.014, major_segs=14, minor_segs=6, center=(lx, 0.34, 1.67))
    # Warm heritage table lantern on the cart counter edge for cozy close-range glow
    add_cylinder(bm_iron, 0.085, 0.075, 0.04, segs=10, center=(cx - 0.88, 0.28, 1.20))
    add_cylinder(bm_lamp, 0.068, 0.072, 0.18, segs=10, center=(cx - 0.88, 0.28, 1.31))
    add_cylinder(bm_iron, 0.095, 0.04, 0.06, segs=10, center=(cx - 0.88, 0.28, 1.43))

    create_mesh_object("Angkringan_TeakCartAndBench", bm_teak, mat_teak)
    create_mesh_object("Angkringan_BambooFrame", bm_bamboo, mat_bamboo, smooth=True)
    create_mesh_object("Angkringan_CanopyTarp", bm_tarp, mat_tarp)
    create_mesh_object("Angkringan_CanopyValance", bm_tarp_trim, mat_tarp_trim)
    create_mesh_object("Angkringan_IronHardware", bm_iron, mat_iron, smooth=True)
    create_mesh_object("Angkringan_CopperKettles", bm_copper, mat_copper, smooth=True)
    create_mesh_object("Angkringan_CeramicWares", bm_ceramic, mat_ceramic, smooth=True)
    create_mesh_object("WarmLamp_AngkringanLanterns", bm_lamp, mat_lamp, smooth=True)

    normalize_and_export("kios_angkringan.glb")


# =============================================================================
# HERO 4: LAMPU JALAN ORNAMEN KLASIK MALIOBORO (ornate_street_lamp.glb) — ~5.4m
# =============================================================================
def build_ornate_street_lamp():
    clear_scene()

    mat_cast_iron = make_pbr_material("MalioboroCastIronGreen_Metal", (0.09, 0.22, 0.16), roughness=0.42, metallic=0.72)
    mat_brass = make_pbr_material("MalioboroBrassTrim_Metal", (0.78, 0.60, 0.24), roughness=0.30, metallic=0.86)
    mat_lamp = make_pbr_material(
        "WarmLamp_GlassLantern",
        (1.0, 0.90, 0.68),
        roughness=0.14,
        metallic=0.0,
        emission_color=(1.0, 0.78, 0.38),
        emission_strength=2.8,
    )

    bm_iron = bmesh.new()
    bm_brass = bmesh.new()
    bm_lamp = bmesh.new()

    # 1. Stepped octagonal cast-iron pedestal base
    add_cylinder(bm_iron, 0.34, 0.30, 0.20, segs=8, center=(0, 0, 0.10))
    add_cylinder(bm_iron, 0.28, 0.22, 0.42, segs=8, center=(0, 0, 0.41))
    add_torus_ring(bm_brass, 0.22, 0.025, major_segs=16, minor_segs=8, center=(0, 0, 0.64))
    add_cylinder(bm_iron, 0.21, 0.14, 0.45, segs=12, center=(0, 0, 0.87))

    # 2. Fluted cast-iron Heritage Column (Z = 1.10 -> 4.35m)
    add_cylinder(bm_iron, 0.125, 0.085, 3.25, segs=14, center=(0, 0, 2.72))
    # 8 Fluted vertical cast-iron ribs along shaft
    for k in range(8):
        ang = (k / 8.0) * math.tau
        add_cylinder(
            bm_iron,
            0.024,
            0.017,
            3.05,
            segs=6,
            center=(math.cos(ang) * 0.102, math.sin(ang) * 0.102, 2.72),
        )
    # Decorative brass collar rings & capital
    for zr, rr in ((1.14, 0.14), (2.55, 0.115), (4.20, 0.10)):
        add_torus_ring(bm_brass, rr, 0.022, major_segs=18, minor_segs=8, center=(0, 0, zr))
    # Flared heritage acanthus capital + central spire finial
    add_cylinder(bm_iron, 0.095, 0.18, 0.28, segs=12, center=(0, 0, 4.46))
    add_cylinder(bm_brass, 0.14, 0.025, 0.48, segs=12, center=(0, 0, 4.84))
    add_uv_sphere(bm_brass, 0.065, segs=12, rings=8, center=(0, 0, 5.10))

    # 3. Twin Ornate Curved S-Scroll Brackets + Hexagonal Heritage Lanterns (symmetric along +/-X)
    for sx in (-1.0, 1.0):
        # Upper curved gooseneck arm
        arm_pts = [
            (sx * 0.08, 0.0, 4.36),
            (sx * 0.34, 0.0, 4.62),
            (sx * 0.66, 0.0, 4.82),
            (sx * 0.90, 0.0, 4.78),
            (sx * 0.96, 0.0, 4.60),
        ]
        add_tube_along_points(bm_iron, arm_pts, 0.026, segs=10)

        # Lower ornate scroll brace S-curve
        scroll_pts = [
            (sx * 0.09, 0.0, 3.82),
            (sx * 0.30, 0.0, 3.92),
            (sx * 0.48, 0.0, 4.18),
            (sx * 0.68, 0.0, 4.44),
            (sx * 0.84, 0.0, 4.66),
        ]
        add_tube_along_points(bm_iron, scroll_pts, 0.018, segs=8)
        # Decorative brass scroll volute medallion
        add_torus_ring(bm_brass, 0.09, 0.016, major_segs=14, minor_segs=6, center=(sx * 0.38, 0.0, 4.24), rot_euler=(math.pi / 2, 0, 0))

        # Hexagonal Heritage Lantern Cage centered at (sx * 0.96, 0, 4.26)
        lx = sx * 0.96
        # Top cap dome & brass finial
        add_cylinder(bm_iron, 0.25, 0.08, 0.16, segs=6, center=(lx, 0, 4.54))
        add_uv_sphere(bm_brass, 0.045, segs=10, rings=8, center=(lx, 0, 4.66))
        # Warm frosted hexagonal glass diffuser
        add_cylinder(bm_lamp, 0.15, 0.20, 0.38, segs=6, center=(lx, 0, 4.28))
        # 6 thin vertical cast-iron cage mullions around the lantern glass
        for m in range(6):
            ang = (m / 6.0) * math.tau
            add_cylinder(
                bm_iron,
                0.012,
                0.012,
                0.40,
                segs=6,
                center=(lx + math.cos(ang) * 0.185, math.sin(ang) * 0.185, 4.28),
            )
        # Bottom lantern cup & finial drop
        add_cylinder(bm_iron, 0.06, 0.15, 0.11, segs=6, center=(lx, 0, 4.04))
        add_uv_sphere(bm_brass, 0.036, segs=10, rings=8, center=(lx, 0, 3.96))

    # Central elevated crown lantern (total height ~5.40m)
    add_cylinder(bm_iron, 0.24, 0.08, 0.16, segs=6, center=(0, 0, 5.26))
    add_uv_sphere(bm_brass, 0.048, segs=10, rings=8, center=(0, 0, 5.38))
    add_cylinder(bm_lamp, 0.14, 0.19, 0.34, segs=6, center=(0, 0, 5.02))

    create_mesh_object("Lamp_FlutedCastIronPost", bm_iron, mat_cast_iron, smooth=True)
    create_mesh_object("Lamp_BrassDetails", bm_brass, mat_brass, smooth=True)
    create_mesh_object("WarmLamp_HeritageGlass", bm_lamp, mat_lamp, smooth=True)

    normalize_and_export("ornate_street_lamp.glb")


def main():
    print(f"[Arscity v11.0] Generating 4 Nusantara Hero Landmarks into {OUT_DIR} ...")
    build_tugu_nusantara()
    build_gapura_nusantara()
    build_kios_angkringan()
    build_ornate_street_lamp()
    print("[Arscity v11.0] All 4 Hero .glb assets generated successfully.")


if __name__ == "__main__":
    main()
