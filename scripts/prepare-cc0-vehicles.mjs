import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';

const ROOT = process.cwd();
const OUT_DIR = path.join(ROOT, 'public', 'models', 'vehicles');
const RAW_DIR = path.join(ROOT, 'node_modules', '.cache', 'cc0-vehicles-raw');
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
  },
  {
    key: 'mpv',
    slugs: ['white-crossover-suv', 'electric-minivan'],
    label: 'MPV Keluarga',
    targetLengthM: 4.48,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
  },
  {
    key: 'sedan',
    slugs: ['silver-sedan-car', 'white-car'],
    label: 'Sedan Modern',
    targetLengthM: 4.66,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
  },
  {
    key: 'shuttle',
    slugs: ['passenger-minibus', 'electric-city-bus'],
    label: 'Bus Kota Mini',
    targetLengthM: 6.35,
    simplifyRatio: 0.38,
    simplifyError: 0.002,
    isScooter: false,
  },
  {
    key: 'compact_scooter',
    slugs: ['modern-commuter-scooter', 'low-poly-scooter'],
    label: 'Skuter Matic',
    targetLengthM: 1.85,
    simplifyRatio: 0.50,
    simplifyError: 0.001,
    isScooter: true,
  },
  {
    key: 'maxi_scooter',
    slugs: ['mint-green-retro-scooter', 'black-moped'],
    label: 'Skuter Maxi',
    targetLengthM: 1.98,
    simplifyRatio: 0.50,
    simplifyError: 0.001,
    isScooter: true,
  },
];

function downloadUrlToFile(url, destPath) {
  execFileSync('curl.exe', ['-fsSL', '--max-time', '90', '-A', 'ArscityAssetPipeline/1.0', '-o', destPath, url], {
    stdio: 'pipe',
  });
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
  let minX = Infinity, minY = Infinity, minZ = Infinity;
  let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
  const accessors = gltf.accessors ?? [];
  const bufferViews = gltf.bufferViews ?? [];

  for (const mesh of gltf.meshes ?? []) {
    for (const prim of mesh.primitives ?? []) {
      if (prim.indices !== undefined && accessors[prim.indices]) {
        triangles += Math.floor((accessors[prim.indices].count ?? 0) / 3);
      } else if (prim.attributes?.POSITION !== undefined && accessors[prim.attributes.POSITION]) {
        triangles += Math.floor((accessors[prim.attributes.POSITION].count ?? 0) / 3);
      }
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

  const sizeX = maxX - minX;
  const sizeY = maxY - minY;
  const sizeZ = maxZ - minZ;

  // Determine longitudinal axis from raw uncompressed bounds (if available)
  const alongX = sizeX > sizeZ * 1.15;

  // Compute front-third vs rear-third upper-profile stats from raw BIN if not Draco-compressed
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
    sizeX,
    sizeY,
    sizeZ,
    alongX,
    negMeanY,
    posMeanY,
    negMaxY,
    posMaxY,
    negCount,
    posCount,
  };
}

function optimizeWithGltfTransform(inPath, outPath, spec) {
  const isWin = process.platform === 'win32';
  const npxBin = isWin ? 'npx.cmd' : 'npx';
  const attempts = [
    [
      '--yes', '@gltf-transform/cli', 'optimize', inPath, outPath,
      '--compress', 'draco',
      '--texture-compress', 'webp',
      '--texture-size', '512',
      '--simplify',
      '--simplify-ratio', String(spec.simplifyRatio),
      '--simplify-error', String(spec.simplifyError),
    ],
    [
      '--yes', '@gltf-transform/cli', 'optimize', inPath, outPath,
      '--compress', 'draco',
      '--texture-compress', 'webp',
      '--texture-size', '512',
    ],
  ];

  for (const args of attempts) {
    try {
      execFileSync(npxBin, args, {
        stdio: 'pipe',
        shell: isWin,
        timeout: 180000,
      });
      if (fs.existsSync(outPath) && fs.statSync(outPath).size > 100) {
        return true;
      }
    } catch (err) {
      console.warn(`[prepare:vehicles] gltf-transform attempt failed for ${spec.key}: ${err.message?.slice(0, 180)}`);
    }
  }
  return false;
}

function suggestYawDeg(info, isScooter) {
  // Normalize so front nose faces +Z and length runs along Z axis.
  if (info.alongX) {
    // Rotating Y by +90 sends +X -> -Z, -X -> +Z
    // Rotating Y by +270 sends +X -> +Z, -X -> -Z
    if (isScooter) {
      // Scooters: handlebar/windshield front end is typically taller (higher maxY/meanY)
      const frontIsPosX = info.posMaxY >= info.negMaxY;
      return frontIsPosX ? 270 : 90;
    } else {
      // Cars: sloping hood front end is typically lower (lower meanY)
      const frontIsPosX = info.posMeanY <= info.negMeanY;
      return frontIsPosX ? 270 : 90;
    }
  } else {
    if (isScooter) {
      const frontIsPosZ = info.posMaxY >= info.negMaxY;
      return frontIsPosZ ? 0 : 180;
    } else {
      const frontIsPosZ = info.posMeanY <= info.negMeanY;
      return frontIsPosZ ? 0 : 180;
    }
  }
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
    console.log(
      `[prepare:vehicles] RAW ${spec.key} (${chosenSlug}): ${(rawInfo.bytes / 1024).toFixed(1)} KB, ` +
        `${rawInfo.triangles} tris, mats=${rawInfo.materials}, ` +
        `size=(${rawInfo.sizeX.toFixed(2)}, ${rawInfo.sizeY.toFixed(2)}, ${rawInfo.sizeZ.toFixed(2)}), ` +
        `alongX=${rawInfo.alongX}, negMeanY=${rawInfo.negMeanY.toFixed(3)}, posMeanY=${rawInfo.posMeanY.toFixed(3)}, ` +
        `negMaxY=${rawInfo.negMaxY.toFixed(3)}, posMaxY=${rawInfo.posMaxY.toFixed(3)}`
    );

    const optOk = optimizeWithGltfTransform(rawPath, outPath, spec);
    if (!optOk) {
      console.warn(`[prepare:vehicles] Falling back to raw GLB copy for ${spec.key}`);
      fs.copyFileSync(rawPath, outPath);
    }

    const outInfo = parseGlbInfo(outPath);
    const yawDeg = yawOverrides[spec.key] ?? suggestYawDeg(rawInfo, spec.isScooter);

    console.log(
      `[prepare:vehicles] OUT ${spec.key}: ${(outInfo.bytes / 1024).toFixed(1)} KB, ` +
        `${outInfo.triangles} tris, ext=[${outInfo.extensionsUsed.join(',')}], yawDeg=${yawDeg}`
    );

    results.push({
      spec,
      chosenSlug,
      rawInfo,
      outInfo,
      yawDeg,
    });
  }

  // Write CC0 license record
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
        `${(r.outInfo.bytes / 1024).toFixed(1)} KB | ${r.outInfo.triangles} tris | yawDeg=${r.yawDeg}`
    ),
    '',
    'All models were optimized locally for real-time WebGL2 instancing (Draco geometry compression + 512px WebP textures).',
  ];
  fs.writeFileSync(LICENSE_PATH, licenseLines.join('\n') + '\n', 'utf8');

  // Update public/models/manifest.json (ONLY public/models/manifest.json, never BlenderAssetManager defaults)
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  manifest.version = '1.2.0';
  manifest.categories = manifest.categories || {};
  manifest.categories.vehicles = manifest.categories.vehicles || {};
  for (const r of results) {
    manifest.categories.vehicles[r.spec.key] = {
      path: `/models/vehicles/${r.spec.key}.glb`,
      label: r.spec.label,
      targetLengthM: r.spec.targetLengthM,
      isFoliage: false,
      calibration: {
        yawDeg: r.yawDeg,
        scaleMultiplier: 1.0,
        autoFit: true,
      },
    };
  }
  fs.writeFileSync(MANIFEST_PATH, JSON.stringify(manifest, null, 2) + '\n', 'utf8');

  if (!keepRaw && fs.existsSync(RAW_DIR)) {
    fs.rmSync(RAW_DIR, { recursive: true, force: true });
  }

  console.log('[prepare:vehicles] All 6 CC0 vehicles downloaded, optimized, and registered in public/models/manifest.json.');
}

main();
