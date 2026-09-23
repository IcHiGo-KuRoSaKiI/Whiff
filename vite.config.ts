import { defineConfig } from 'vite';

export default defineConfig({
  build: {
    rollupOptions: {
      output: { manualChunks: { 'world-engine': ['three', 'three/addons/controls/OrbitControls.js'] } },
    },
  },
});
