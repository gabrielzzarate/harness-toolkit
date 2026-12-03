import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import { chmodSync, copyFileSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

// Runs a copy of the scripts next to a fake build, so they resolve the server path as in a real
// checkout, against a temp config, a fake "Claude" process, and an app name that doesn't exist.
let tmp: string;
let config: string;
let server: string;
let fakeClaude: ChildProcess | undefined;
const appPath = () => `/HTFake-${process.pid}.app/Contents/MacOS/HTFake`;

beforeEach(() => {
  // Real path: on macOS tmpdir() is under /var, a symlink the scripts resolve to /private/var.
  tmp = realpathSync(mkdtempSync(join(tmpdir(), 'harness-register-')));
  mkdirSync(join(tmp, 'scripts'));
  for (const name of ['register-when-claude-quits.mjs', 'install-desktop-server.mjs']) {
    copyFileSync(join(import.meta.dirname, name), join(tmp, 'scripts', name));
  }
  server = join(tmp, 'dist/node/mcp/main.js');
  mkdirSync(join(tmp, 'dist/node/mcp'), { recursive: true });
  writeFileSync(server, '');
  config = join(tmp, 'config.json');
});

afterEach(() => {
  fakeClaude?.kill();
  fakeClaude = undefined;
  rmSync(tmp, { recursive: true, force: true });
});

const env = (extra: Record<string, string> = {}) => ({
  ...process.env,
  CLAUDE_DESKTOP_CONFIG: config,
  HARNESS_WAIT_FOR: appPath(),
  HARNESS_REOPEN_APP: 'HarnessToolkitTestNoSuchApp',
  ...extra,
});
const script = () => join(tmp, 'scripts', 'register-when-claude-quits.mjs');
const status = () => spawnSync(process.execPath, [script(), '--status'], { env: env(), encoding: 'utf8' }).stdout.trim();
const writeEntry = (entry: unknown) => writeFileSync(config, JSON.stringify({ mcpServers: { 'harness-toolkit': entry } }));

function startFakeClaude(seconds: number) {
  fakeClaude = spawn('sleep', [String(seconds)], { argv0: appPath(), stdio: 'ignore' });
}

function run(extra: Record<string, string> = {}): Promise<{ out: string; ms: number }> {
  const started = Date.now();
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [script()], { env: env(extra) });
    let out = '';
    child.stdout.on('data', (chunk) => (out += chunk));
    child.stderr.on('data', (chunk) => (out += chunk));
    child.on('exit', () => resolve({ out, ms: Date.now() - started }));
  });
}

describe('--status', () => {
  it('says missing without an entry', () => {
    expect(status()).toBe('missing');
  });

  it('says registered for this checkout and this Node', () => {
    writeEntry({ command: process.execPath, args: [server] });
    expect(status()).toBe('registered');
  });

  it('names another checkout', () => {
    writeEntry({ command: process.execPath, args: ['/elsewhere/main.js'] });
    expect(status()).toBe('elsewhere: /elsewhere/main.js');
  });

  it('flags a Node that is gone, too old, or not the one in use', () => {
    writeEntry({ command: '/no/such/node', args: [server] });
    expect(status()).toMatch(/^stale: Node \/no\/such\/node is missing/);

    const fakeNode = (version: string) => {
      const path = join(tmp, `node-${version}`);
      writeFileSync(path, `#!/bin/sh\necho ${version}\n`);
      chmodSync(path, 0o755);
      return path;
    };
    writeEntry({ command: fakeNode('v18.20.0'), args: [server] });
    expect(status()).toMatch(/older than v20/);
    writeEntry({ command: fakeNode('v22.1.0'), args: [server] });
    expect(status()).toMatch(/^stale: registered with .*node-v22\.1\.0, not /);
  });
});

describe('waiting for Claude', () => {
  it('registers only after Claude quits, then reopens it', async () => {
    writeFileSync(config, '{}');
    startFakeClaude(3);
    const { out, ms } = await run({ HARNESS_WAIT_MAX_S: '60' });
    expect(ms).toBeGreaterThan(3000);
    expect(out).toMatch(/waiting for Claude to quit[\s\S]*registered harness-toolkit[\s\S]*reopened HarnessToolkitTestNoSuchApp/);
    expect(JSON.parse(readFileSync(config, 'utf8')).mcpServers['harness-toolkit'].args).toEqual([server]);
    expect(status()).toBe('registered');
  }, 30_000);

  it('reopens Claude even when registering fails', async () => {
    writeFileSync(config, '{not json');
    const { out } = await run();
    expect(out).toMatch(/install-desktop-server\.mjs exited with 1[\s\S]*reopened HarnessToolkitTestNoSuchApp/);
  }, 30_000);

  it('gives up while Claude is still open, leaving the config and Claude alone', async () => {
    writeFileSync(config, '{}');
    startFakeClaude(30);
    const { out } = await run({ HARNESS_WAIT_MAX_S: '1' });
    expect(out).toMatch(/gave up: Claude was still running after 1 s/);
    expect(out).not.toMatch(/reopened/);
    expect(readFileSync(config, 'utf8')).toBe('{}');
  }, 30_000);
});
