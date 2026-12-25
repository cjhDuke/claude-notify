import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: '.',
  build: {
    outDir: '../server/public',
    emptyOutDir: false,
    sourcemap: false,
  },
  plugins: [react()],
});
