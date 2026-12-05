import { vanillaExtractPlugin } from '@vanilla-extract/vite-plugin';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'ui',
  plugins: [vanillaExtractPlugin(), react()],
  // inspector-ui/ sits outside ui/, so Vite would otherwise leave stale files there.
  build: { outDir: '../inspector-ui', emptyOutDir: true },
});
