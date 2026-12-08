import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

// Dev server only. `factory inspect` still binds `inspector.port` (default 0).
const inspectPort = process.env.FACTORY_INSPECT_PORT || '4317';

export default defineConfig({
  root: 'ui',
  plugins: [vanillaExtractPlugin(), react()],
  server: {
    host: '127.0.0.1',
    proxy: { '/api': `http://127.0.0.1:${inspectPort}` },
  },
  // inspector-ui/ sits outside ui/, so Vite would otherwise leave stale files there.
  build: { outDir: '../inspector-ui', emptyOutDir: true },
});
