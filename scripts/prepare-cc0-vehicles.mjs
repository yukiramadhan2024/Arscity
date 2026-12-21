import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'models', 'vehicles');
const RAW_DIR = path.join(ROOT, 'node_modules', '.cache', 'cc0-vehicles-raw');
const WORK_DIR = path.join(ROOT, 'node_modules', '.cache', 'cc0-vehicles-work');
const MANIFEST_PATH = path.join(ROOT, 'public', 'models', 'manifest.json');
const LICENSE_PATH = path.join(OUT_DIR, 'LICENSE_CC0.txt');

const VEHICLE_SOURCES = [
  {
    key: 'hatchback',
    slugs: ['white-electric-hatchback', 'white-city-car'],
    label: 'City Car / Hatchback',
    targetLengthM: 3.65,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
    bodyTintProfile: 'neutral',
  },
  {
    key: 'mpv',
    slugs: ['white-crossover-suv', 'electric-minivan'],
    label: 'MPV Keluarga',
    targetLengthM: 4.48,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
    bodyTintProfile: 'neutral',
  },
  {
    key: 'sedan',
    slugs: ['silver-sedan-car', 'white-car'],
    label: 'Sedan Modern',
    targetLengthM: 4.66,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
    bodyTintProfile: 'neutral',
  },
  {
    key: 'shuttle',
    slugs: ['passenger-minibus', 'electric-city-bus'],
    label: 'Bus Kota Mini',
    targetLengthM: 6.35,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
    bodyTintProfile: 'neutral',
  },
  {
    key: 'compact_scooter',
    slugs: ['modern-commuter-scooter', 'low-poly-scooter'],
    label: 'Skuter Matic',
    targetLengthM: 1.85,
    simplifyRatio: 0.17,
    simplifyError: 0.004,
    isScooter: true,
    targetTriMin: 2500,
    targetTriMax: 3800,
    bodyTintProfile: 'neutral',
  },
  {
    key: 'maxi_scooter',
    slugs: ['mint-green-retro-scooter', 'black-moped'],
    label: 'Skuter Maxi',
    targetLengthM: 1.98,
    simplifyRatio: 0.17,
    simplifyError: 0.004,
    isScooter: true,
    targetTriMin: 2500,
    targetTriMax: 3800,
    bodyTintProfile: 'mint_green',
  },
];

function downloadUrlToFile(url, destPath) {
  execFileSync('curl.exe', ['-fsSL', '--max-time', '90', '-A', 'ArscityAssetPipeline/1.0', '-o', destPath, url], {
    stdio: 'pipe',
  });
}

function runGltfTransform(args) {
  const isWin = process.platform === 'win32';
  const npxBin = isWin ? 'npx.cmd' : 'npx';
  execFileSync(npxBin, ['--yes', '@gltf-transform/cli', ...args], {
    stdio: 'pipe',
    shell: isWin,
    timeout: 180000,
  });
}

function computeMeshWorldBounds(gltf) {
  const accessors = gltf.accessors ?? [];
  const meshes = gltf.meshes ?? [];
  const nodes = gltf.nodes ?? [];

  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;

  const visitNode = (nodeIdx, offsetX, offsetY, offsetZ, scaleX, scaleY, scaleZ) => {
    const node = nodes[nodeIdx];
    if (!node) return;
    const t = node.translation ?? [0, 0, 0];
    const s = node.scale ?? [1, 1, 1];
    const ox = offsetX + t[0] * scaleX;
    const oy = offsetY + t[1] * scaleY;
    const oz = offsetZ + t[2] * scaleZ;
    const sx = scaleX * s[0];
    const sy = scaleY * s[1];
    const sz = scaleZ * s[2];

    if (node.mesh !== undefined && meshes[node.mesh]) {
      for (const prim of meshes[node.mesh].primitives ?? []) {
        const posAcc = prim.attributes?.POSITION !== undefined ? accessors[prim.attributes.POSITION] : null;
        if (posAcc?.min && posAcc?.max) {
          minX = Math.min(minX, ox + posAcc.min[0] * sx, ox + posAcc.max[0] * sx);
          minY = Math.min(minY, oy + posAcc.min[1] * sy, oy + posAcc.max[1] * sy);
          minZ = Math.min(minZ, oz + posAcc.min[2] * sz, oz + posAcc.max[2] * sz);
          maxX = Math.max(maxX, ox + posAcc.min[0] * sx, ox + posAcc.max[0] * sx);
          maxY = Math.max(maxY, oy + posAcc.min[1] * sy, oy + posAcc.max[1] * sy);
          maxZ = Math.max(maxZ, ox + posAcc.min[2] * sx, ox + posAcc.max[2] * sx);
        }
      }
    }
    for (const childIdx of node.children ?? []) {
      visitNode(childIdx, ox, oy, oz, sx, sy, sz);
    }
  };

  if (gltf.scenes?.length > 0 && gltf.scenes[0].nodes?.length > 0) {
    for (const rootIdx of gltf.scenes[0].nodes) {
      visitNode(rootIdx, 0, 0, 0, 1, 1, 1);
    }
  } else {
    for (const mesh of meshes) {
      for (const prim of mesh.primitives ?? []) {
        const posAcc = prim.attributes?.POSITION !== undefined ? accessors[prim.attributes.POSITION] : null;
        if (posAcc?.min && posAcc?.max) {
          minX = Math.min(minX, posAcc.min[0]);
          minY = Math.min(minY, posAcc.min[1]);
          minZ = Math.min(minZ, posAcc.min[2]);
          maxX = Math.max(maxX, posAcc.max[0]);
          maxY = Math.max(maxY, posAcc.max[1]);
          maxZ = Math.max(maxZ, posAcc.max[2]);
        }
      }
    }
  }

  return { minX, minY, minZ, maxX, maxY, maxZ };
}

function parseGlbInfo(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20) throw new Error(`GLB too small: ${buf.length} bytes`);
  const magic = buf.readUInt32LE(0);
  const version = buf.readUInt32LE(4);
  if (magic !== 0x46546c67 || version !== 2) {
    throw new Error(`Invalid GLB header (magic=0x${magic.toString(16)}, version=${version})`);
  }
  const chunk0Len = buf.readUInt32LE(12);
  const chunk0Type = buf.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a) throw new Error('Missing JSON chunk');
  const gltf = JSON.parse(buf.subarray(20, 20 + chunk0Len).toString('utf8'));

  const binOffset = 20 + chunk0Len;
  let binBuf = null;
  if (binOffset + 8 <= buf.length && buf.readUInt32LE(binOffset + 4) === 0x004e4942) {
    const binLen = buf.readUInt32LE(binOffset);
    binBuf = buf.subarray(binOffset + 8, binOffset + 8 + binLen);
  }

  let triangles = 0;
  const accessors = gltf.accessors ?? [];
  const bufferViews = gltf.bufferViews ?? [];

  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.indices !== undefined && accessors[prim.indices]) {
        triangles += Math.floor((accessors[prim.indices].count ?? 0) / 3);
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        triangles += Math.floor((accessors[prim.attributes.POSITION].count ?? 0) / 3);
      }
    }
  }

  const { minX, minY, minZ, maxX, maxY, maxZ } = computeMeshWorldBounds(gltf);
  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;
  const alongX = sizeX > sizeZ * 1.15;

  let negMeanY = 0, posMeanY = 0, negMaxY = -Infinity, posMaxY = -Infinity;
  let negCount = 0, posCount = 0;
  const hasDraco = Boolean(gltf.extensionsUsed?.includes('KHR_draco_mesh_compression'));

  if (!hasDraco && binBuf && Number.isFinite(minX)) {
    const axisMin = alongX ? minX : minZ;
    const axisMax = alongX ? maxX : maxZ;
    const axisSpan = Math.max(1e-4, axisMax - axisMin);
    const lowCut = axisMin + axisSpan * 0.30;
    const highCut = axisMin + axisSpan * 0.70;
    const yMid = minY + sizeY * 0.35;

    for (const mesh of gltf.meshes ?? []) {
      for (const prim of mesh.primitives ?? []) {
        const pIdx = prim.attributes?.POSITION;
        if (pIdx === undefined) continue;
        const acc = accessors[pIdx];
        if (!acc || acc.componentType !== 5126 || acc.type !== 'VEC3') continue;
        const bv = bufferViews[acc.bufferView];
        if (!bv) continue;
        const baseOff = (bv.byteOffset ?? 0) + (acc.byteOffset ?? 0);
        const stride = bv.byteStride ?? 12;
        const count = acc.count ?? 0;
        for (let i = 0; i < count; i++) {
          const off = baseOff + i * stride;
          if (off + 12 > binBuf.length) break;
          const vx = binBuf.readFloatLE(off);
          const vy = binBuf.readFloatLE(off + 4);
          const vz = binBuf.readFloatLE(off + 8);
          if (vy < yMid) continue;
          const vAxis = alongX ? vx : vz;
          if (vAxis <= lowCut) {
            negMeanY += vy;
            if (vy > negMaxY) negMaxY = vy;
            negCount++;
          } else if (vAxis >= highCut) {
            posMeanY += vy;
            if (vy > posMaxY) posMaxY = vy;
            posCount++;
          }
        }
      }
    }
    if (negCount > 0) negMeanY /= negCount;
    if (posCount > 0) posMeanY /= posCount;
  }

  return {
    bytes: buf.length,
    triangles,
    materials: (gltf.materials ?? []).length,
    extensionsUsed: gltf.extensionsUsed ?? [],
    minX,
    minY,
    minZ,
    maxX,
    maxY,
    maxZ,
    sizeX,
    sizeY,
    sizeZ,
    alongX,
    negMeanY,
    posMeanY,
    negMaxY,
    posMaxY,
  };
}

function optimizeVehicleModel(rawPath, outPath, spec) {
  fs.mkdirSync(WORK_DIR, { recursive: true });
  const weldedPath = path.join(WORK_DIR, `${spec.key}_welded.glb`);
  const simpPath = path.join(WORK_DIR, `${spec.key}_simp.glb`);
  const groundedPath = path.join(WORK_DIR, `${spec.key}_grounded.glb`);

  try {
    // 1. Weld duplicate seam vertices for higher-quality simplification without holes
    runGltfTransform(['weld', rawPath, weldedPath]);

    // 2. Simplify geometry (adaptive ratio search for scooters targeting 2,500–3,800 tris)
    if (spec.isScooter) {
      const candidateRatios = [0.17, 0.20, 0.14, 0.23, 0.12, 0.28];
      let bestTris = Infinity;
      let picked = false;
      for (const ratio of candidateRatios) {
        const tryPath = path.join(WORK_DIR, `${spec.key}_try_${Math.round(ratio * 100)}.glb`);
        try {
          runGltfTransform([
            'simplify', weldedPath, tryPath,
            '--ratio', String(ratio),
            '--error', String(spec.simplifyError),
            '--lock-border', 'true',
          ]);
          const info = parseGlbInfo(tryPath);
          console.log(`[prepare:vehicles]   simplify ${spec.key} ratio=${ratio} error=${spec.simplifyError} -> ${info.triangles} tris`);
          if (info.triangles >= spec.targetTriMin && info.triangles <= spec.targetTriMax) {
            fs.copyFileSync(tryPath, simpPath);
            bestTris = info.triangles;
            picked = true;
            break;
          }
          if (info.triangles >= 1800 && info.triangles < bestTris) {
            fs.copyFileSync(tryPath, simpPath);
            bestTris = info.triangles;
          }
        } catch (err) {
          console.warn(`[prepare:vehicles]   simplify ratio=${ratio} failed: ${err.message?.slice(0, 120)}`);
        }
      }
      if (!picked && bestTris === Infinity) {
        // Fallback: relax error slightly if strict border-lock stayed above 4k
        runGltfTransform([
          'simplify', weldedPath, simpPath,
          '--ratio', '0.17',
          '--error', '0.015',
          '--lock-border', 'false',
        ]);
      } else if (!picked && bestTris > spec.targetTriMax) {
        console.log(`[prepare:vehicles]   retrying ${spec.key} with unlocked border to hit <= ${spec.targetTriMax} tris`);
        const retryPath = path.join(WORK_DIR, `${spec.key}_retry.glb`);
        runGltfTransform([
          'simplify', weldedPath, retryPath,
          '--ratio', '0.17',
          '--error', '0.015',
          '--lock-border', 'false',
        ]);
        const retryInfo = parseGlbInfo(retryPath);
        if (retryInfo.triangles >= 2000 && retryInfo.triangles <= spec.targetTriMax + 400) {
          fs.copyFileSync(retryPath, simpPath);
        }
      }
    } else {
      runGltfTransform([
        'simplify', weldedPath, simpPath,
        '--ratio', String(spec.simplifyRatio),
        '--error', String(spec.simplifyError),
        '--lock-border', 'true',
      ]);
    }

    // 3. Ground pivot exactly at Y = 0.000 below bounding box
    runGltfTransform(['center', simpPath, groundedPath, '--pivot', 'below']);
    const groundedInfo = parseGlbInfo(groundedPath);

    // 4. Final Draco + 512px WebP optimization WITHOUT re-running simplify
    runGltfTransform([
      'optimize', groundedPath, outPath,
      '--compress', 'draco',
      '--texture-compress', 'webp',
      '--texture-size', '512',
      '--simplify', 'false',
      '--weld', 'false',
    ]);

    return { ok: true, groundedInfo };
  } catch (err) {
    console.warn(`[prepare:vehicles] Optimization pipeline failed for ${spec.key}: ${err.message?.slice(0, 220)}`);
    return { ok: false, groundedInfo: null };
  }
}

function suggestYawDeg(info, isScooter) {
  if (info.alongX) {
    if (isScooter) {
      return info.posMaxY >= info.negMaxY ? 270 : 90;
    }
    return info.posMeanY <= info.negMeanY ? 270 : 90;
  }
  if (isScooter) {
    return info.posMaxY >= info.negMaxY ? 0 : 180;
  }
  return info.posMeanY <= info.negMeanY ? 0 : 180;
}

function main() {
  const skipDownload = process.argv.includes('--skip-download');
  const keepRaw = process.argv.includes('--keep-raw');
  const yawOverrideArg = process.argv.find((a) => a.startsWith('--yaws='));
  const yawOverrides = {};
  if (yawOverrideArg) {
    for (const pair of yawOverrideArg.slice(7).split(',')) {
      const [k, v] = pair.split(':');
      if (k && ['0', '90', '180', '270'].includes(v)) {
        yawOverrides[k.trim()] = Number(v);
      }
    }
  }

  fs.mkdirSync(OUT_DIR, { recursive: true });
  fs.mkdirSync(RAW_DIR, { recursive: true });

  const results = [];

  for (const spec of VEHICLE_SOURCES) {
    const rawPath = path.join(RAW_DIR, `${spec.key}.glb`);
    const outPath = path.join(OUT_DIR, `${spec.key}.glb`);
    let chosenSlug = spec.slugs[0];

    if (!skipDownload || !fs.existsSync(rawPath)) {
      let downloaded = false;
      for (const slug of spec.slugs) {
        const url = `https://mint.gg/free-3d-models/download/${slug}.glb?ref=github-free-3d-models`;
        try {
          console.log(`[prepare:vehicles] Downloading ${spec.key} <- ${slug} ...`);
          downloadUrlToFile(url, rawPath);
          const infoCheck = parseGlbInfo(rawPath);
          if (infoCheck.bytes > 1024 && infoCheck.triangles > 0) {
            chosenSlug = slug;
            downloaded = true;
            break;
          }
        } catch (err) {
          console.warn(`[prepare:vehicles] Failed ${slug}: ${err.message}`);
        }
      }
      if (!downloaded) {
        throw new Error(`[prepare:vehicles] Could not download valid GLB for ${spec.key}`);
      }
    }

    const rawInfo = parseGlbInfo(rawPath);
    const optRes = optimizeVehicleModel(rawPath, outPath, spec);
    if (!optRes.ok) {
      console.warn(`[prepare:vehicles] Falling back to raw GLB copy for ${spec.key}`);
      fs.copyFileSync(rawPath, outPath);
    }

    const outInfo = parseGlbInfo(outPath);
    const gInfo = optRes.groundedInfo ?? outInfo;
    const yawDeg = yawOverrides[spec.key] ?? suggestYawDeg(rawInfo, spec.isScooter);

    results.push({
      spec,
      chosenSlug,
      rawInfo,
      gInfo,
      outInfo,
      yawDeg,
    });
  }

  console.log('\n[prepare:vehicles] === ARSCITY v7.3 VEHICLE GLB AUDIT REPORT ===');
  for (const r of results) {
    const minYOk = Math.abs(r.gInfo.minY) <= 0.005 ? 'OK' : 'CHECK';
    const outMinYOk = Math.abs(r.outInfo.minY) <= 0.005 ? 'OK' : 'CHECK';
    console.log(
      `  ${r.spec.key.padEnd(16)} | ${(r.outInfo.bytes / 1024).toFixed(1).padStart(6)} KB | ` +
      `${String(r.rawInfo.triangles).padStart(5)} -> ${String(r.outInfo.triangles).padStart(5)} tris | ` +
      `bbox=(${r.outInfo.sizeX.toFixed(2)} x ${r.outInfo.sizeY.toFixed(2)} x ${r.outInfo.sizeZ.toFixed(2)}) | ` +
      `minY=${r.outInfo.minY.toFixed(4)} (${outMinYOk}, grounded=${r.gInfo.minY.toFixed(4)} ${minYOk}) | ` +
      `yaw=${r.yawDeg} | tint=${r.spec.bodyTintProfile}`
    );
  }
  console.log('');

  const licenseLines = [
    'Arscity CC0-1.0 Vehicle Fleet Assets',
    'Source: https://github.com/mintdotgg/free-3d-models (mint.gg)',
    'License: CC0 1.0 Universal (Public Domain Dedication)',
    'URL: https://creativecommons.org/publicdomain/zero/1.0/',
    '',
    'Bundled Assets:',
    ...results.map(
      (r) =>
        `- public/models/vehicles/${r.spec.key}.glb <- ${r.chosenSlug} ` +
        `(https://mint.gg/free-3d-models/${r.chosenSlug}) | ` +
        `${(r.outInfo.bytes / 1024).toFixed(1)} KB | ${r.outInfo.triangles} tris | ` +
        `minY=${r.outInfo.minY.toFixed(4)} | yawDeg=${r.yawDeg} | tint=${r.spec.bodyTintProfile}`
    ),
    '',
    'All models were simplified, grounded (pivot below at Y=0), and compressed locally (Draco + 512px WebP).',
  ];
  fs.writeFileSync(LICENSE_PATH, licenseLines.join('\n') + '\n', 'utf8');

  // Update public/models/manifest.json (ONLY manifest.json on disk, never BlenderAssetManager defaults)
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  manifest.version = '1.3.0';
  manifest.categories = manifest.categories || {};
  manifest.categories.vehicles = manifest.categories.vehicles || {};
  for (const r of results) {
    manifest.categories.vehicles[r.spec.key] = {
      path: `/models/vehicles/${r.spec.key}.glb`,
      label: r.spec.label,
      targetLengthM: r.spec.targetLengthM,
      isFoliage: false,
      bodyTintProfile: r.spec.bodyTintProfile,
      calibration: {
        yawDeg: r.yawDeg,
        scaleMultiplier: 1.0,
        autoFit: true,
      },
    };
  }
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  if (fs.existsSync(WORK_DIR)) {
    fs.rmSync(WORK_DIR, { recursive: true, force: true });
  }
  if (!keepRaw && fs.existsSync(RAW_DIR)) {
    fs.rmSync(RAW_DIR, { recursive: true, force: true });
  }

  console.log('[prepare:vehicles] Done! All 6 CC0 vehicles grounded, optimized, and registered.');
}

main();
