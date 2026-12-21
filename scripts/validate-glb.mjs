import fs from 'node:fs';
import path from 'node:path';

const ROOT = process.cwd();
const DRACO_WASM = path.join(ROOT, 'public', 'draco', 'draco_decoder.wasm');
const MANIFEST_PATH = path.join(ROOT, 'public', 'models', 'manifest.json');
const MODELS_DIR = path.join(ROOT, 'public', 'models');

const REQUIRED_CATEGORIES = ['vehicles', 'npcs', 'trees', 'props', 'furniture', 'buildings'];
const MAX_GLB_BYTES_WARN = 15 * 1024 * 1024;
const MAX_TRIANGLES_WARN = 60000;

function validateGlbBinary(filePath) {
  const buf = fs.readFileSync(filePath);
  const errors = [];
  const warnings = [];
  if (buf.length < 20) {
    errors.push(`File too small (${buf.length} bytes)`);
    return { errors, warnings, bytes: buf.length, triangles: 0 };
  }
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  const declaredLen = buf.readUInt32LE(8);
  if (magic !== 0x46546c67) {
    errors.push(`Invalid GLB magic header: 0x${magic.toString(16)} (expected glTF)`);
  }
  if (version !== 2) {
    errors.push(`Unsupported glTF version: ${version} (expected 2)`);
  }
  if (declaredLen !== buf.length) {
    warnings.push(`Declared length (${declaredLen}) differs from file size (${buf.length})`);
  }

  let triangles = 0;
  const chunk0Len = buf.readUInt32LE(12);
  const chunk0Type = buf.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a) {
    errors.push(`Missing JSON chunk at offset 12`);
  } else if (20 + chunk0Len <= buf.length) {
    try {
      const jsonStr = buf.subarray(20, 20 + chunk0Len).toString('utf8');
      const gltf = JSON.parse(jsonStr);
      const accessors = gltf.accessors ?? [];
      for (const mesh of gltf.meshes ?? []) {
        for (const prim of mesh.primitives ?? []) {
          if (prim.indices !== undefined && accessors[prim.indices]) {
            triangles += Math.floor((accessors[prim.indices].count ?? 0) / 3);
          } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
            triangles += Math.floor((accessors[prim.attributes.POSITION].count ?? 0) / 3);
          }
        }
      }
    } catch (err) {
      errors.push(`Failed to parse GLB JSON chunk: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  if (buf.length > MAX_GLB_BYTES_WARN) {
    warnings.push(`Large GLB (${(buf.length / (1024 * 1024)).toFixed(2)} MB > 15 MB budget)`);
  }
  if (triangles > MAX_TRIANGLES_WARN) {
    warnings.push(`High triangle count (${triangles.toLocaleString()} > ${MAX_TRIANGLES_WARN.toLocaleString()})`);
  }
  return { errors, warnings, bytes: buf.length, triangles };
}

function main() {
  let hasError = false;

  if (!fs.existsSync(DRACO_WASM)) {
    console.error(`[validate:models] MISSING Draco decoder: ${DRACO_WASM}`);
    hasError = true;
  } else {
    const wasmBytes = fs.statSync(DRACO_WASM).size;
    console.log(`[validate:models] Draco WASM OK (${(wasmBytes / 1024).toFixed(1)} KB)`);
  }

  if (!fs.existsSync(MANIFEST_PATH)) {
    console.error(`[validate:models] MISSING manifest: ${MANIFEST_PATH}`);
    process.exit(1);
  }

  let manifest;
  try {
    manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  } catch (err) {
    console.error(`[validate:models] Invalid manifest JSON: ${err instanceof Error ? err.message : String(err)}`);
    process.exit(1);
  }

  let totalSlots = 0;
  let configuredSlots = 0;
  const categories = manifest.categories ?? {};
  for (const cat of REQUIRED_CATEGORIES) {
    if (!categories[cat] || typeof categories[cat] !== 'object') {
      console.error(`[validate:models] Missing required category "${cat}" in manifest.json`);
      hasError = true;
      continue;
    }
    for (const [key, entry] of Object.entries(categories[cat])) {
      totalSlots++;
      if (entry && typeof entry.path === 'string' && entry.path.trim().length > 0) {
        configuredSlots++;
        const rel = entry.path.replace(/^\/+/, '');
        const full = path.join(ROOT, 'public', rel);
        if (!fs.existsSync(full)) {
          console.warn(`[validate:models] Slot ${cat}/${key} references missing file: public/${rel}`);
        } else {
          const res = validateGlbBinary(full);
          if (res.errors.length > 0) {
            hasError = true;
            console.error(`[validate:models] INVALID ${cat}/${key}: ${res.errors.join('; ')}`);
          } else {
            console.log(`[validate:models] OK ${cat}/${key} (${(res.bytes / 1024).toFixed(1)} KB, ~${res.triangles} tris)`);
          }
          for (const w of res.warnings) {
            console.warn(`[validate:models] WARN ${cat}/${key}: ${w}`);
          }
        }
      }
    }
  }

  // Also scan any unreferenced .glb files inside public/models/
  const walkGlb = (dir) => {
    if (!fs.existsSync(dir)) return;
    for (const dirent of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, dirent.name);
      if (dirent.isDirectory()) walkGlb(full);
      else if (dirent.name.toLowerCase().endsWith('.glb')) {
        const res = validateGlbBinary(full);
        if (res.errors.length > 0) {
          hasError = true;
          console.error(`[validate:models] INVALID ${path.relative(ROOT, full)}: ${res.errors.join('; ')}`);
        }
      }
    }
  };
  walkGlb(MODELS_DIR);

  console.log(
    `[validate:models] Summary: ${totalSlots} optional slots registered, ${configuredSlots} custom GLB path(s) configured.`
  );
  if (configuredSlots === 0) {
    console.log('[validate:models] Zero custom GLB files configured yet — Arscity will use procedural v6.3 assets cleanly.');
  }
  process.exit(hasError ? 1 : 0);
}

main();
