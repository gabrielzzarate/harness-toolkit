import { homedir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';
import { defaultStatePath } from '../core/state/store.js';
import { createApp } from '../server/app.js';
import { createEventHub } from '../server/events.js';
import { createApiTools } from './api-tools.js';
import { createMcpHandler } from './protocol.js';

/**
 * The MCP server the Mac app calls through the Claude desktop app, which starts
 * it from claude_desktop_config.json (see scripts/install-desktop-server.mjs).
 * It runs the same API as the command-line server, with plain Node file
 * access, so the app needs no full access to this computer.
 */

// stdout carries the protocol; anything logged goes to stderr.
console.log = console.error;

const claudeDir = resolve(process.env.CLAUDE_CONFIG_DIR ?? join(homedir(), '.claude'));
const hub = createEventHub();
const app = createApp({ claudeDir, statePath: resolve(defaultStatePath()), watch: true, hub });
const handle = createMcpHandler(createApiTools(app, hub), { name: 'harness-toolkit', version: '0.1.0' });

createInterface({ input: process.stdin }).on('line', (line) => {
  if (!line.trim()) return;
  void handle(line).then((response) => {
    if (response) process.stdout.write(JSON.stringify(response) + '\n');
  });
});
process.stdin.on('end', () => process.exit(0));
