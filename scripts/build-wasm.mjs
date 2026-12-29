import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cppDir = path.join(rootDir, 'cpp');
const outDir = path.join(rootDir, 'public', 'wasm');
const outWasm = path.join(outDir, 'arscity_core.wasm');

const sources = [
  path.join(cppDir, 'core', 'terrain', 'TerrainKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'TrafficKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'PedestrianKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'FloodSimulationKernel.cpp'),
  path.join(cppDir, 'core', 'textures', 'PbrTextureKernel.cpp'),
  path.join(cppDir, 'core', 'analysis', 'UrbanAnalysisKernel.cpp'),
  path.join(cppDir, 'core', 'zoning', 'ZoningGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'roads', 'RoadGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'roads', 'RoadSpatialKernel.cpp'),
  path.join(cppDir, 'core', 'geometry', 'MeshBufferKernel.cpp'),
  path.join(cppDir, 'core', 'physics', 'PhysicsLodKernel.cpp'),
  path.join(cppDir, 'core', 'aesthetics', 'SubdivisionAestheticKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'BiomeFloraKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'BuildingGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'FacadeTectonicKernel.cpp'),
  path.join(cppDir, 'core', 'roads', 'IntersectionGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'transit', 'TransitGraphKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'FloraGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'AgentMeshKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'InteriorGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'FurnitureMeshKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'TectonicComponentKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'HydrologyMeshKernel.cpp'),
  path.join(cppDir, 'core', 'roads', 'StreetscapePropKernel.cpp'),
  path.join(cppDir, 'core', 'spatial', 'SpatialCullingBatchKernel.cpp'),
  path.join(cppDir, 'core', 'analysis', 'MicroclimateAcousticKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'HydroRunoffStructuralKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'PrefabArchetypeKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'CustomCadGeometryKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'PlacemakingPropKernel.cpp'),
  path.join(cppDir, 'core', 'zoning', 'DistrictSubdivisionKernel.cpp'),
  path.join(cppDir, 'core', 'roads', 'BridgeViaductMeshKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'AtmosphereWeatherKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'RoofEquipmentMeshKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'InteriorLayoutSolverKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'RoofSuperstructureKernel.cpp'),
  path.join(cppDir, 'core', 'audio', 'ProceduralAudioDspKernel.cpp'),
  path.join(cppDir, 'core', 'textures', 'ArchitecturalPbrAtlasKernel.cpp'),
  path.join(cppDir, 'core', 'animation', 'SpringKinematicsKernel.cpp'),
  path.join(cppDir, 'core', 'io', 'CityBinaryCodecKernel.cpp'),
  path.join(cppDir, 'core', 'zoning', 'LotEvaluationBatchKernel.cpp'),
  path.join(cppDir, 'core', 'spatial', 'RoadCurvatureSplineKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'CatalogParametricKernel.cpp'),
  path.join(cppDir, 'core', 'spatial', 'SnapGizmoRayKernel.cpp'),
  path.join(cppDir, 'core', 'analysis', 'SolarVentilationScoreKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'ProceduralMapGeneratorKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'SkyDomeLightingKernel.cpp'),
  path.join(cppDir, 'core', 'analysis', 'CityEconomyAndInfraKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'LandscapeBiomeLayoutKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'CurtainWallGlazingKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'WindAndFoliageSwayKernel.cpp'),
  path.join(cppDir, 'core', 'roads', 'IntersectionSignalPhaseKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'CrowdFlowFieldKernel.cpp'),
  path.join(cppDir, 'core', 'analysis', 'PhotoOpticsCameraKernel.cpp'),
  path.join(cppDir, 'core', 'buildings', 'BuildingThermalEnvelopeKernel.cpp'),
  path.join(cppDir, 'core', 'world', 'CoastalWaveHydroKernel.cpp'),
  path.join(cppDir, 'core', 'physics', 'CollisionKernel.cpp'),
  path.join(cppDir, 'core', 'render', 'VisibilityCullerKernel.cpp'),
  path.join(cppDir, 'core', 'simulation', 'ClimateGridKernel.cpp'),
  path.join(cppDir, 'wasm', 'exports.cpp'),
];

function commandWorks(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, { stdio: 'pipe', shell: false });
  return res.status === 0;
}

function findCompiler() {
  // 1. Prefer Emscripten if installed
  for (const em of ['em++', 'em++.bat', 'C:\\emsdk\\upstream\\emscripten\\em++.bat']) {
    if (commandWorks(em)) return { kind: 'emcc', bin: em };
  }

  // 2. Standalone LLVM Clang++ with wasm32 + SIMD128 (Android NDK / LLVM)
  const localAppData = process.env.LOCALAPPDATA || '';
  const ndkRoot = path.join(localAppData, 'Android', 'Sdk', 'ndk');
  if (fs.existsSync(ndkRoot)) {
    const versions = fs.readdirSync(ndkRoot).sort().reverse();
    for (const ver of versions) {
      const candidate = path.join(ndkRoot, ver, 'toolchains', 'llvm', 'prebuilt', 'windows-x86_64', 'bin', 'clang++.exe');
      if (fs.existsSync(candidate) && commandWorks(candidate)) {
        return { kind: 'clang-wasm', bin: candidate };
      }
    }
  }

  for (const cl of ['clang++', 'C:\\Program Files\\LLVM\\bin\\clang++.exe']) {
    if (commandWorks(cl)) return { kind: 'clang-wasm', bin: cl };
  }

  // 3. Zig C++20 compiler targeting wasm32-freestanding + simd128
  for (const z of ['zig', path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'zig.exe')]) {
    if (commandWorks(z, ['version'])) return { kind: 'zig-wasm', bin: z };
  }

  return null;
}

fs.mkdirSync(outDir, { recursive: true });
const compiler = findCompiler();
if (!compiler) {
  console.error('[build-wasm] No WASM-capable C++20 compiler found (em++, clang++, or zig).');
  process.exit(1);
}

console.log(`[build-wasm] Using ${compiler.kind}: ${compiler.bin}`);

if (compiler.kind === 'emcc') {
  const args = [
    '-std=c++20',
    '-O3',
    '-msimd128',
    '-fno-exceptions',
    '-fno-rtti',
    `-I${cppDir}`,
    '-sSTANDALONE_WASM=1',
    '-sINITIAL_MEMORY=67108864',
    '-sALLOW_MEMORY_GROWTH=1',
    '--no-entry',
    '-o',
    outWasm,
    ...sources,
  ];
  execFileSync(compiler.bin, args, { stdio: 'inherit' });
} else if (compiler.kind === 'clang-wasm') {
  const args = [
    '--target=wasm32',
    '-mexec-model=reactor',
    '-std=c++20',
    '-O3',
    '-msimd128',
    '-nostdlib',
    '-fno-exceptions',
    '-fno-rtti',
    '-fno-threadsafe-statics',
    '-ffunction-sections',
    '-fdata-sections',
    `-I${cppDir}`,
    '-Wl,--no-entry',
    '-Wl,--gc-sections',
    '-Wl,--export-dynamic',
    '-Wl,--export=__wasm_call_ctors',
    '-Wl,--initial-memory=67108864',
    '-Wl,--max-memory=134217728',
    '-o',
    outWasm,
    ...sources,
  ];
  execFileSync(compiler.bin, args, { stdio: 'inherit' });
} else {
  const args = [
    'c++',
    '-target',
    'wasm32-freestanding',
    '-mcpu=generic+simd128',
    '-std=c++20',
    '-O3',
    '-fno-exceptions',
    '-fno-rtti',
    '-ffunction-sections',
    '-fdata-sections',
    `-I${cppDir}`,
    '-Wl,--no-entry',
    '-Wl,--gc-sections',
    '-Wl,--export-dynamic',
    '-Wl,--export=__wasm_call_ctors',
    '-Wl,--initial-memory=67108864',
    '-Wl,--max-memory=134217728',
    '-o',
    outWasm,
    ...sources,
  ];
  execFileSync(compiler.bin, args, { stdio: 'inherit' });
}

const stat = fs.statSync(outWasm);
console.log(`[build-wasm] Built ${path.relative(rootDir, outWasm)} (${(stat.size / 1024).toFixed(2)} KB, C++20 SIMD128)`);
