import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const cppDir = path.join(rootDir, 'cpp');
const buildDir = path.join(cppDir, 'build');
const outExe = path.join(buildDir, process.platform === 'win32' ? 'arscity_cpp_tests.exe' : 'arscity_cpp_tests');
const outWasm = path.join(buildDir, 'arscity_cpp_tests.wasm');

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
  path.join(cppDir, 'tests', 'cpp_core_tests.cpp'),
];

function commandWorks(cmd, args = ['--version']) {
  const res = spawnSync(cmd, args, { stdio: 'pipe', shell: false });
  return res.status === 0;
}

function findNativeCompiler() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const zigCandidates = [
    'zig',
    path.join(localAppData, 'Microsoft', 'WinGet', 'Links', 'zig.exe'),
  ];
  for (const z of zigCandidates) {
    if (commandWorks(z, ['version'])) return { kind: 'zig', bin: z };
  }
  for (const cc of ['g++', 'clang++']) {
    if (commandWorks(cc)) return { kind: 'gnu', bin: cc };
  }
  return null;
}

function findWasmClang() {
  const localAppData = process.env.LOCALAPPDATA || '';
  const ndkRoot = path.join(localAppData, 'Android', 'Sdk', 'ndk');
  if (fs.existsSync(ndkRoot)) {
    const versions = fs.readdirSync(ndkRoot).sort().reverse();
    for (const ver of versions) {
      const candidate = path.join(ndkRoot, ver, 'toolchains', 'llvm', 'prebuilt', 'windows-x86_64', 'bin', 'clang++.exe');
      if (fs.existsSync(candidate) && commandWorks(candidate)) {
        return candidate;
      }
    }
  }
  for (const cl of ['clang++', 'C:\\Program Files\\LLVM\\bin\\clang++.exe']) {
    if (commandWorks(cl)) return cl;
  }
  return null;
}

fs.mkdirSync(buildDir, { recursive: true });
const native = findNativeCompiler();

if (native) {
  console.log(`[test-cpp] Compiling native C++20 tests with ${native.kind}: ${native.bin}`);
  if (native.kind === 'zig') {
    execFileSync(native.bin, ['c++', '-std=c++20', '-O2', `-I${cppDir}`, '-o', outExe, ...sources], { stdio: 'inherit' });
  } else {
    execFileSync(native.bin, ['-std=c++20', '-O2', `-I${cppDir}`, '-o', outExe, ...sources], { stdio: 'inherit' });
  }
  execFileSync(outExe, [], { stdio: 'inherit' });
} else {
  const clangWasm = findWasmClang();
  if (!clangWasm) {
    console.error('[test-cpp] No C++20 compiler found for native or wasm32 test execution.');
    process.exit(1);
  }
  console.log(`[test-cpp] Compiling C++20 SIMD128 test binary with clang-wasm: ${clangWasm}`);
  execFileSync(
    clangWasm,
    [
      '--target=wasm32',
      '-mexec-model=reactor',
      '-std=c++20',
      '-O2',
      '-msimd128',
      '-nostdlib',
      '-fno-exceptions',
      '-fno-rtti',
      '-fno-threadsafe-statics',
      `-I${cppDir}`,
      '-Wl,--no-entry',
      '-Wl,--export-dynamic',
      '-Wl,--export=__wasm_call_ctors',
      '-Wl,--initial-memory=50331648',
      '-Wl,--max-memory=67108864',
      '-o',
      outWasm,
      ...sources,
    ],
    { stdio: 'inherit' }
  );

  const bytes = fs.readFileSync(outWasm);
  const mod = new WebAssembly.Module(bytes);
  const inst = new WebAssembly.Instance(mod);
  const exportsObj = inst.exports;
  if (typeof exportsObj.__wasm_call_ctors === 'function') {
    exportsObj.__wasm_call_ctors();
  }
  const failed = exportsObj.run_all_cpp_tests();
  const total = exportsObj.get_tests_run();
  const passed = total - failed;
  const failMask = exportsObj.get_fail_mask();
  console.log(`Arscity C++20 Core Tests (wasm32-simd128): ${passed} / ${total} passed.`);
  if (failed > 0) {
    console.error(`[test-cpp] ${failed} C++20 assertion(s) failed (mask=0x${(failMask >>> 0).toString(16)}).`);
    process.exit(1);
  }
}
