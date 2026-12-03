import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * The artifact build: the UI as one HTML file to publish as a Claude artifact
 * and install as a desktop app. Its API runs in the local MCP server
 * (src/mcp), so no server code is bundled here.
 */
export default defineConfig({
  root: 'src/artifact',
  plugins: [react(), viteSingleFile()],
  build: {
    outDir: '../../dist/artifact',
    emptyOutDir: true,
    target: 'es2023',
  },
});
