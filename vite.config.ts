import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    target: 'es2022', // top-level await for the lazily loaded wiring
    rollupOptions: {
      output: { manualChunks: { 'world-engine': ['three', 'three/addons/controls/OrbitControls.js'] } },
    },
  },
});
