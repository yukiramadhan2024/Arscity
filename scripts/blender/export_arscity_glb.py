"""
Arscity v6.3 — Blender 3.6+/4.x Drop-In GLB Export Script
=========================================================
Normalizes selected mesh objects to metric scale (1 unit = 1m), grounds the
lowest bounding-box vertex cleanly to Z = 0 (glTF Y-up min.y = 0), applies
transforms, and exports a Draco + WebP compressed .glb ready to drop into
`public/models/` and wire in `public/models/manifest.json`.

Usage (headless):
  blender --background my_asset.blend --python scripts/blender/export_arscity_glb.py -- --output public/models/vehicles/mpv.glb
"""

import os
import sys
import mathutils
import bpy


def parse_output_path(default_path="arscity_asset.glb"):
    if "--" not in sys.argv:
        return default_path
    args = sys.argv[sys.argv.index("--") + 1:]
    for i, token in enumerate(args):
        if token in ("--output", "-o") and i + 1 < len(args):
            return args[i + 1]
    return default_path


def normalize_selected_objects():
    # Ensure metric scale (1 unit = 1 meter)
    bpy.context.scene.unit_settings.system = "METRIC"
    bpy.context.scene.unit_settings.scale_length = 1.0

    meshes = [obj for obj in bpy.context.selected_objects if obj.type == "MESH"]
    if not meshes:
        meshes = [obj for obj in bpy.context.scene.objects if obj.type == "MESH"]
        for obj in meshes:
            obj.select_set(True)

    if not meshes:
        raise RuntimeError("No mesh objects found to export.")

    # Apply rotation & scale transforms
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    # Compute world-space bounding box minimum Z & horizontal center
    min_x, max_x = float("inf"), float("-inf")
    min_y, max_y = float("inf"), float("-inf")
    min_z = float("inf")
    for obj in meshes:
        for corner in obj.bound_box:
            world_pt = obj.matrix_world @ mathutils.Vector(corner)
            min_x = min(min_x, world_pt.x)
            max_x = max(max_x, world_pt.x)
            min_y = min(min_y, world_pt.y)
            max_y = max(max_y, world_pt.y)
            min_z = min(min_z, world_pt.z)

    center_x = (min_x + max_x) * 0.5
    center_y = (min_y + max_y) * 0.5
    offset = mathutils.Vector((-center_x, -center_y, -min_z))

    # Shift top-level selected objects so pivot base sits strictly on Z = 0
    selected_set = set(meshes)
    for obj in meshes:
        if obj.parent not in selected_set:
            obj.location += offset

    bpy.ops.object.transform_apply(location=True, rotation=False, scale=False)
    print(f"[Arscity Export] Normalized {len(meshes)} mesh(es) to metric scale and grounded Z = 0.")


def export_glb(output_path):
    os.makedirs(os.path.dirname(os.path.abspath(output_path)), exist_ok=True)
    export_kwargs = {
        "filepath": output_path,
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
    # Blender 3.6+/4.x supports WEBP texture format directly inside glTF exporter
    try:
        export_kwargs["export_image_format"] = "WEBP"
        bpy.ops.export_scene.gltf(**export_kwargs)
    except TypeError:
        export_kwargs.pop("export_image_format", None)
        bpy.ops.export_scene.gltf(**export_kwargs)

    print(f"[Arscity Export] Exported Draco + WebP GLB -> {output_path}")


def main():
    output_path = parse_output_path()
    normalize_selected_objects()
    export_glb(output_path)


if __name__ == "__main__":
    main()
