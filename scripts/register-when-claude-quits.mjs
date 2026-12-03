#!/usr/bin/env node
// Finishes the Mac app setup without a terminal: waits for the Claude desktop app to quit,
// registers the harness-toolkit server (install-desktop-server.mjs), then reopens Claude.
//
//   --status   print whether Claude's config starts this checkout's server with this Node, and exit
//   --detach   hand this script to launchd and return at once, so it outlives Claude quitting
//
// register-when-claude-quits.test.ts points it elsewhere with CLAUDE_DESKTOP_CONFIG (the config
// file), HARNESS_WAIT_FOR (the process path to wait on), HARNESS_WAIT_MAX_S (the timeout) and
// HARNESS_REOPEN_APP (the app to reopen).
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const LABEL = 'com.harness-toolkit.register';
const DEFAULT_WAIT_S = 1800;
const self = fileURLToPath(import.meta.url);
const installer = fileURLToPath(new URL('./install-desktop-server.mjs', import.meta.url));
const server = fileURLToPath(new URL('../dist/node/mcp/main.js', import.meta.url));
const config =
  process.env.CLAUDE_DESKTOP_CONFIG ?? join(homedir(), 'Library/Application Support/Claude/claude_desktop_config.json');
const log = join(homedir(), 'Library/Logs/harness-toolkit/register.log');
const waitFor = process.env.HARNESS_WAIT_FOR ?? '/Claude.app/Contents/MacOS/Claude';
const reopenApp = process.env.HARNESS_REOPEN_APP ?? 'Claude';
const requested = Number(process.env.HARNESS_WAIT_MAX_S);
const maxSeconds = Number.isFinite(requested) && requested > 0 ? requested : DEFAULT_WAIT_S;
const say = (message) => console.log(`${new Date().toISOString()} ${message}`);

if (process.argv.includes('--status')) {
  console.log(status());
  process.exit(0);
}

if (process.argv.includes('--detach')) {
  mkdirSync(dirname(log), { recursive: true });
  // launchd starts jobs with an almost empty environment: pass on what the scripts read.
  const keep = ['HOME', 'USER', 'PATH', 'CLAUDE_DESKTOP_CONFIG', 'CLAUDE_CONFIG_DIR', 'HARNESS_TOOLKIT_STATE', 'XDG_CONFIG_HOME', 'HARNESS_WAIT_FOR', 'HARNESS_WAIT_MAX_S', 'HARNESS_REOPEN_APP'];
  const env = keep.filter((key) => process.env[key]).map((key) => `${key}=${process.env[key]}`);
  submit(['/usr/bin/env', ...env, 'HARNESS_UNDER_LAUNCHD=1', process.execPath, self]);
  console.log(`Waiting for Claude to quit (up to ${Math.round(maxSeconds / 60)} minutes). Log: ${log}`);
  process.exit(0);
}

/**
 * `registered` only when Claude would start this checkout's server with a working Node 20+ that
 * is the Node running this script; otherwise why not, so the caller knows to register again.
 */
function status() {
  let entry;
  try {
    entry = JSON.parse(readFileSync(config, 'utf8')).mcpServers?.['harness-toolkit'];
  } catch {
    entry = undefined;
  }
  const path = entry?.args?.[0];
  if (!path) return 'missing';
  if (path !== server) return `elsewhere: ${path}`;
  const node = entry.command;
  const version = typeof node === 'string' && existsSync(node) ? spawnSync(node, ['--version'], { encoding: 'utf8' }).stdout?.trim() : '';
  if (!/^v(\d+)\./.test(version ?? '') || Number(version.slice(1).split('.')[0]) < 20) return `stale: Node ${node} is missing or older than v20`;
  if (node !== process.execPath) return `stale: registered with ${node}, not ${process.execPath}`;
  return 'registered';
}

/** `launchctl remove` returns before a running job is gone, so wait for it before submitting again. */
function submit(program) {
  spawnSync('launchctl', ['remove', LABEL]);
  for (let attempt = 0; ; attempt++) {
    const gone = spawnSync('launchctl', ['list', LABEL]).status !== 0;
    if (gone) {
      const result = spawnSync('launchctl', ['submit', '-l', LABEL, '-o', log, '-e', log, '--', ...program], { encoding: 'utf8' });
      if (result.status === 0) return;
      if (attempt >= 20) throw new Error(`launchctl submit failed: ${result.stderr.trim()}`);
    } else if (attempt >= 20) {
      throw new Error(`an earlier ${LABEL} job is still running`);
    }
    spawnSync('sleep', ['0.25']);
  }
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
} catch (err) {
  say(err instanceof Error ? err.message : String(err));
} finally {
  // Whatever happened, a person who quit Claude for this gets it back.
  if (!running()) {
    spawnSync('open', ['-a', reopenApp]);
    say(`reopened ${reopenApp}`);
  }
  // A submitted job restarts whenever it exits; removing it is what ends it for good.
  if (process.env.HARNESS_UNDER_LAUNCHD) spawnSync('launchctl', ['remove', LABEL]);
}
