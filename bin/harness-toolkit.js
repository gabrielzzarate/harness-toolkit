#!/usr/bin/env node
// Builds the app on first run (or when dist/ is missing), then starts the server.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const serverEntry = join(root, 'dist/node/server/main.js');
const webEntry = join(root, 'dist/web/index.html');

if (!existsSync(serverEntry) || !existsSync(webEntry)) {
  console.log('harness-toolkit: building (first run)...');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const result = spawnSync(npm, ['run', 'build'], { cwd: root, stdio: 'inherit' });
  if (result.status !== 0) {
    console.error('harness-toolkit: build failed');
    process.exit(result.status ?? 1);
  }
}

await import(pathToFileURL(serverEntry).href);
