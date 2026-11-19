import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { serve } from '@hono/node-server';
import open from 'open';
import { defaultStatePath } from '../core/state/store.js';
import { createApp } from './app.js';
import { findFreePort } from './port.js';

const HOST = '127.0.0.1';
const DEFAULT_PORT = 4317;

const { values: args } = parseArgs({
  options: {
    port: { type: 'string' },
    'no-open': { type: 'boolean', default: false },
    help: { type: 'boolean', short: 'h', default: false },
  },
});

if (args.help) {
  console.log(`Usage: harness-toolkit [--port <n>] [--no-open]

  --port <n>   Preferred port (default ${DEFAULT_PORT}). The next free port is used if taken.
  --no-open    Don't open the browser.

Reads CLAUDE_CONFIG_DIR if set, otherwise ~/.claude.
Stores favorites in HARNESS_TOOLKIT_STATE if set, otherwise
$XDG_CONFIG_HOME/harness-toolkit/state.json (default ~/.config/...).`);
  process.exit(0);
}

const claudeDir = resolve(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'));
const statePath = resolve(defaultStatePath());

// main.js is built to dist/node/server/, and the SPA to dist/web/.
const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '../../web');

const preferred = Number(args.port ?? process.env.HARNESS_TOOLKIT_PORT ?? DEFAULT_PORT);
const port = await findFreePort(preferred, HOST);

const shutdown = new AbortController();
const app = createApp({
  claudeDir,
  statePath,
  webRoot: existsSync(join(webRoot, 'index.html')) ? webRoot : undefined,
  watch: true,
  signal: shutdown.signal,
});

const server = serve({ fetch: app.fetch, hostname: HOST, port }, () => {
  const url = `http://${HOST}:${port}`;
  console.log(`harness-toolkit running at ${url}`);
  console.log(`Scanning ${claudeDir}`);
  console.log(`State file ${statePath}`);
  if (!args['no-open']) {
    open(url).catch(() => console.log('Could not open a browser. Visit the URL above.'));
  }
});

// Clean shutdown: stop the watchers, end open event streams, then close the
// server. A second signal, or a server that won't close, exits right away.
function stop() {
  if (shutdown.signal.aborted) process.exit(1);
  shutdown.abort();
  server.close(() => process.exit(0));
  if ('closeAllConnections' in server) server.closeAllConnections();
  setTimeout(() => process.exit(0), 2_000).unref();
}
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
