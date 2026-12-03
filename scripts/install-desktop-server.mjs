#!/usr/bin/env node
// Registers the harness-toolkit MCP server with the Claude desktop app, which is
// where the Mac app reaches it from. Run it with `npm run install:desktop`.
// The Claude app MUST be closed: it rewrites this file from memory and would drop the entry.
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const NAME = 'harness-toolkit';
const config =
  process.env.CLAUDE_DESKTOP_CONFIG ?? join(homedir(), 'Library/Application Support/Claude/claude_desktop_config.json');
const server = fileURLToPath(new URL('../dist/node/mcp/main.js', import.meta.url));

if (!existsSync(server)) {
  console.error(`${server} is missing. Run \`npm run build\` first.`);
  process.exit(1);
}

// pgrep misses the app under some sandboxes; ps does not.
const appRunning = () =>
  execFileSync('ps', ['-axo', 'comm'], { encoding: 'utf8' })
    .split('\n')
    .some((line) => line.trim().endsWith('/Claude.app/Contents/MacOS/Claude'));

if (!process.env.CLAUDE_DESKTOP_CONFIG && appRunning()) {
  console.error('Quit the Claude desktop app first (⌘Q), then run this again.');
  process.exit(1);
}

// The app doesn't load the shell's environment, so pass on the settings the server reads.
const env = Object.fromEntries(
  ['CLAUDE_CONFIG_DIR', 'HARNESS_TOOLKIT_STATE', 'XDG_CONFIG_HOME'].flatMap((key) =>
    process.env[key] ? [[key, process.env[key]]] : [],
  ),
);

const current = existsSync(config) ? JSON.parse(readFileSync(config, 'utf8')) : {};
if (existsSync(config)) copyFileSync(config, `${config}.bak-${NAME}`);
current.mcpServers = {
  ...current.mcpServers,
  // Absolute paths: the app doesn't see the shell's PATH, where nvm's node lives.
  [NAME]: { command: process.execPath, args: [server], ...(Object.keys(env).length > 0 && { env }) },
};
writeFileSync(config, JSON.stringify(current, null, 2) + '\n');
console.log(`Added ${NAME} to ${config}\nOpen the Claude desktop app. Settings → Developer should list ${NAME}.`);
