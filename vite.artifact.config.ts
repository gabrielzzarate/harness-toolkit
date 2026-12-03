import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

/**
 * The artifact build: the whole app (UI and API) as one HTML file to publish
 * as a Claude artifact and install as a desktop app. Node built-ins resolve to
 * shims over the desktop app's file API (src/artifact/shims), and the server's
 * fs.watch watcher is swapped for a polling one.
 */
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url));

const shims: Record<string, string> = {
  'node:fs/promises': here('src/artifact/shims/fs-promises.ts'),
  'node:fs': here('src/artifact/shims/fs.ts'),
  'node:path': here('src/artifact/shims/path.ts'),
  'node:os': here('src/artifact/shims/os.ts'),
  'node:crypto': here('src/artifact/shims/crypto.ts'),
};

/** live-catalog.ts imports './path-watcher.js'; in the artifact that's the polling watcher. */
function pollingWatcher(): Plugin {
  return {
    name: 'harness-polling-watcher',
    enforce: 'pre',
    resolveId(source, importer) {
      if (source === './path-watcher.js' && importer?.endsWith('live-catalog.ts')) {
        return here('src/artifact/polling-watcher.ts');
      }
      return null;
    },
  };
}

export default defineConfig({
  root: 'src/artifact',
  plugins: [pollingWatcher(), react(), viteSingleFile()],
  resolve: { alias: shims },
  build: {
    outDir: '../../dist/artifact',
    emptyOutDir: true,
    target: 'es2023',
  },
});
