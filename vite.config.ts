import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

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
        manualChunks(id) {
          const normalized = id.replace(/\\/g, '/');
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
          if (normalized.includes('/src/buildings/')) {
            return 'chunk-buildings';
          }
          if (
            normalized.includes('/src/simulation/') ||
            normalized.includes('/src/analysis/') ||
            normalized.includes('/src/aesthetics/') ||
            normalized.includes('/src/world/') ||
            normalized.includes('/src/roads/') ||
            normalized.includes('/src/zones/')
          ) {
            return 'chunk-urban-engine';
          }
          return undefined;
        }
      }
    }
  }
});
