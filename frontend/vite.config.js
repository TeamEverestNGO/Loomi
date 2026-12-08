import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

const apiTarget = process.env.VITE_API_TARGET || 'http://127.0.0.1:8090';

// Production build goes straight into ../static, which FastAPI serves.
export default defineConfig({
  plugins: [react()],
  build: { outDir: '../static', emptyOutDir: true },
  server: {
    proxy: {
      '/api': apiTarget,
      '/v1': apiTarget,
    },
  },
});
