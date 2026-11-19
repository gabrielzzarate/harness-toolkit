import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  root: 'src/web',
  plugins: [react()],
  build: {
    outDir: '../../dist/web',
    emptyOutDir: true,
  },
  server: {
    // Vite's default "localhost" can bind only [::1], which browsers resolving to 127.0.0.1 can't reach.
    host: '127.0.0.1',
    // In dev, the API runs separately (npm run dev:server).
    // The trailing slash keeps the module src/web/api.ts from matching.
    proxy: { '/api/': 'http://127.0.0.1:4318' },
  },
});
