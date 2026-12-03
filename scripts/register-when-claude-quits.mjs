#!/usr/bin/env node
// Finishes the Mac app setup without a terminal: waits for the Claude desktop app to quit,
// registers the harness-toolkit server (install-desktop-server.mjs), then reopens Claude.
//
//   --status   print whether Claude's config already starts this checkout's server, and exit
//   --detach   hand this script to launchd and return at once, so it outlives Claude quitting
//
// Tests point it elsewhere with CLAUDE_DESKTOP_CONFIG (the config file), HARNESS_WAIT_FOR (the
// process path to wait on), HARNESS_WAIT_MAX_S (the timeout) and HARNESS_NO_REOPEN=1.
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'com.harness-toolkit.register';
const self = fileURLToPath(import.meta.url);
const installer = fileURLToPath(new URL('./install-desktop-server.mjs', import.meta.url));
const server = fileURLToPath(new URL('../dist/node/mcp/main.js', import.meta.url));
const config =
  process.env.CLAUDE_DESKTOP_CONFIG ?? join(homedir(), 'Library/Application Support/Claude/claude_desktop_config.json');
const log = join(homedir(), 'Library/Logs/harness-toolkit/register.log');
const waitFor = process.env.HARNESS_WAIT_FOR ?? '/Claude.app/Contents/MacOS/Claude';
const maxSeconds = Number(process.env.HARNESS_WAIT_MAX_S ?? 1800);
const say = (message) => console.log(`${new Date().toISOString()} ${message}`);

if (process.argv.includes('--status')) {
  let current;
  try {
    current = JSON.parse(readFileSync(config, 'utf8')).mcpServers?.['harness-toolkit']?.args?.[0];
  } catch {
    current = undefined;
  }
  console.log(current === server ? 'registered' : current ? `elsewhere: ${current}` : 'missing');
  process.exit(0);
}

if (process.argv.includes('--detach')) {
  mkdirSync(dirname(log), { recursive: true });
  spawnSync('launchctl', ['remove', LABEL]);
  // launchd starts jobs with an almost empty environment: pass on what the scripts read.
  const keep = ['HOME', 'USER', 'PATH', 'CLAUDE_DESKTOP_CONFIG', 'CLAUDE_CONFIG_DIR', 'HARNESS_TOOLKIT_STATE', 'XDG_CONFIG_HOME', 'HARNESS_WAIT_FOR', 'HARNESS_WAIT_MAX_S', 'HARNESS_NO_REOPEN'];
  const env = keep.filter((key) => process.env[key]).map((key) => `${key}=${process.env[key]}`);
  execFileSync('launchctl', ['submit', '-l', LABEL, '-o', log, '-e', log, '--', '/usr/bin/env', ...env, process.execPath, self]);
  console.log(`Waiting for Claude to quit (up to ${Math.round(maxSeconds / 60)} minutes). Log: ${log}`);
  process.exit(0);
}

const running = () =>
  execFileSync('ps', ['-axo', 'comm'], { encoding: 'utf8' })
    .split('\n')
    .some((line) => line.trim().endsWith(waitFor));
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

try {
  if (!existsSync(server)) throw new Error(`${server} is missing; run npm run build first`);
  say('waiting for Claude to quit');
  const deadline = Date.now() + maxSeconds * 1000;
  while (running()) {
    if (Date.now() > deadline) throw new Error(`gave up: Claude was still running after ${maxSeconds} s`);
    await sleep(2000);
  }
  // Claude writes its config as it quits; let that land before editing it.
  await sleep(3000);
  const result = spawnSync(process.execPath, [installer], { stdio: 'inherit' });
  if (result.status !== 0) throw new Error(`install-desktop-server.mjs exited with ${result.status}`);
  say('registered harness-toolkit');
  if (!process.env.HARNESS_NO_REOPEN) {
    spawnSync('open', ['-a', 'Claude']);
    say('reopened Claude');
  }
} catch (err) {
  say(err instanceof Error ? err.message : String(err));
} finally {
  // A submitted job restarts whenever it exits; removing it is what ends it for good.
  spawnSync('launchctl', ['remove', LABEL]);
}
