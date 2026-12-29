import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

/**
 * Resolves Vite/Rollup manual chunk names cleanly by vendor & acyclic domain layer:
 *   Layer 0: vendor-three, vendor-react, vendor-ui
 *   Layer 1: chunk-core-runtime (shared leaf types, wasm bridges, materials, assets, audio, math)
 *   Layer 2: chunk-buildings
 *   Layer 3: chunk-world-terrain
 *   Layer 4: chunk-roads-zones
 *   Layer 5: chunk-analysis-aesthetics
 *   Layer 6: chunk-simulation
 *
 * Splits the legacy monolithic urban-engine bundle (~1.8 MB) into focused domain chunks
 * with zero Rollup circular chunk warnings and clean production builds.
 */
export function resolveManualChunk(id: string): string | undefined {
  const normalized = id.replace(/\\/g, '/');

  // Layer 0: Third-party vendor chunks
  if (normalized.includes('/node_modules/three/')) {
    return 'vendor-three';
  }
  if (
    normalized.includes('/node_modules/framer-motion/') ||
    normalized.includes('/node_modules/lucide-react/')
  ) {
    return 'vendor-ui';
  }
  if (
    normalized.includes('/node_modules/react/') ||
    normalized.includes('/node_modules/react-dom/') ||
    normalized.includes('/node_modules/scheduler/') ||
    normalized.includes('/node_modules/zustand/')
  ) {
    return 'vendor-react';
  }

  // Lazy UI / Feature chunks
  if (normalized.includes('/src/education/')) {
    return 'chunk-education';
  }
  if (normalized.includes('/src/ui/components/CustomBuildingCreatorModal')) {
    return 'chunk-cad-studio';
  }
  if (
    normalized.includes('/src/io/RealWorldExporter') ||
    normalized.includes('/src/io/GeoJSONImporter') ||
    normalized.includes('/src/ui/components/RealWorldExportModal')
  ) {
    return 'chunk-export-gis';
  }

  // Layer 1: Shared leaf runtime foundation (breaks cross-domain Rollup hoisting cycles)
  if (
    normalized.includes('/node_modules/earcut/') ||
    normalized.includes('/src/materials/') ||
    normalized.includes('/src/assets/') ||
    normalized.includes('/src/audio/') ||
    normalized.includes('/src/wasm/WasmCoreBridge') ||
    normalized.includes('/src/wasm/WasmGeometryBridge') ||
    normalized.includes('/src/wasm/WasmPhase3Batch') ||
    normalized.includes('/src/core/math/') ||
    normalized.includes('/src/core/ConstructionAnimator') ||
    normalized.includes('/src/core/engine/BatchGeometryHelper') ||
    normalized.includes('/src/core/engine/MatrixOptimizer') ||
    normalized.includes('/src/buildings/BuildingCatalogRegistry') ||
    normalized.includes('/src/buildings/PrefabTypes') ||
    normalized.includes('/src/roads/RoadTypes') ||
    normalized.includes('/src/zones/ZoneTypes') ||
    normalized.includes('/src/simulation/PlayerAvatarTypes')
  ) {
    return 'chunk-core-runtime';
  }

  // Layer 2: Buildings domain
  if (normalized.includes('/src/buildings/')) {
    return 'chunk-buildings';
  }

  // Layer 6 override for weather simulation module living under src/world/
  if (normalized.includes('/src/world/WeatherSystem')) {
    return 'chunk-simulation';
  }

  // Layer 3: World & Terrain domain
  if (normalized.includes('/src/world/')) {
    return 'chunk-world-terrain';
  }

  // Layer 4: Roads & Zones domain (including traffic signals, lot runoff, parked vehicle builders, & phase-2 code batch)
  if (
    normalized.includes('/src/roads/') ||
    normalized.includes('/src/zones/') ||
    normalized.includes('/src/wasm/WasmPhase2Batch') ||
    normalized.includes('/src/simulation/TrafficSignalSystem') ||
    normalized.includes('/src/simulation/ProceduralVehicleBuilder') ||
    normalized.includes('/src/simulation/RunoffSimulator')
  ) {
    return 'chunk-roads-zones';
  }

  // Layer 5: Urban Analysis & Aesthetics domain (including cost estimator & analysis worker bridge used directly by analysis)
  if (
    normalized.includes('/src/analysis/') ||
    normalized.includes('/src/aesthetics/') ||
    normalized.includes('/src/simulation/CostEstimator') ||
    normalized.includes('/src/simulation/SimulationWorkerBridge')
  ) {
    return 'chunk-analysis-aesthetics';
  }

  // Layer 6: Dynamic City Simulation domain
  if (normalized.includes('/src/simulation/')) {
    return 'chunk-simulation';
  }

  return undefined;
}

export default defineConfig({
  base: './',
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src')
    }
  },
  server: {
    port: 5173,
    host: true
  },
  worker: {
    format: 'es',
  },
  build: {
    chunkSizeWarningLimit: 1250,
    rollupOptions: {
      output: {
        manualChunks: resolveManualChunk,
      }
    }
  }
});
