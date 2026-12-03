import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CatalogResponse } from '../core/catalog/types.js';
import { createApiTools } from '../mcp/api-tools.js';
import type { Tool } from '../mcp/protocol.js';
import { createApp } from '../server/app.js';
import { createEventHub, type EventHub } from '../server/events.js';
import { pollChanges, routeApiToMcp, type CallTool } from './mcp-bridge.js';

let tmp: string;
let hub: EventHub;
let tools: Tool[];
let callTool: CallTool;
let page: typeof globalThis;

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-bridge-'));
  for (let i = 0; i < 30; i++) {
    await mkdir(join(tmp, 'claude', 'skills', `s${i}`), { recursive: true });
    await writeFile(join(tmp, 'claude', 'skills', `s${i}`, 'SKILL.md'), `---\nname: s${i}\n---\n${randomBytes(15_000).toString('hex')}\n`);
  }
  hub = createEventHub();
  tools = createApiTools(createApp({ claudeDir: join(tmp, 'claude'), statePath: join(tmp, 'state.json'), hub }), hub);
  callTool = vi.fn((name: string, input: Record<string, unknown>) => tools.find((t) => t.name === name)!.run(input));
  page = { fetch: vi.fn(async () => new Response('network')) } as unknown as typeof globalThis;
  routeApiToMcp(callTool, page);
});

afterEach(async () => {
  hub.close();
  await rm(tmp, { recursive: true, force: true });
});

describe('MCP bridge', () => {
  it('serves a large API response through gzip pieces', async () => {
    const response = await page.fetch('/api/catalog');
    expect(response.status).toBe(200);
    const catalog = (await response.json()) as CatalogResponse;
    expect(catalog.items).toHaveLength(30);
    expect(vi.mocked(callTool).mock.calls.map(([name]) => name)).toContain('api_more');
  });

  it('sends writes with their method and body', async () => {
    const response = await page.fetch('/api/sections', { method: 'POST', body: JSON.stringify({ name: 'Daily' }) });
    expect(response.status).toBe(201);
    expect(callTool).toHaveBeenCalledWith('api_send', { method: 'POST', path: '/api/sections', body: '{"name":"Daily"}' });
  });

  it('leaves other requests to the real fetch', async () => {
    expect(await (await page.fetch('https://example.com/x')).text()).toBe('network');
  });

  it('rejects the fetch with the tool error code', async () => {
    routeApiToMcp(() => Promise.reject({ code: 'server_not_connected', message: 'no host' }), page);
    await expect(page.fetch('/api/catalog')).rejects.toThrow('server_not_connected: no host');
  });

  it('fires a live event when the server reports a change', async () => {
    vi.useFakeTimers();
    try {
      const fire = vi.fn();
      const stop = pollChanges(callTool, fire, { intervalMs: 1000, target: {} as typeof globalThis });
      await vi.advanceTimersByTimeAsync(0);
      await page.fetch('/api/sections', { method: 'POST', body: JSON.stringify({ name: 'Later' }) });
      await vi.advanceTimersByTimeAsync(1000);
      stop();
      expect(fire).toHaveBeenCalledWith('state-changed');
    } finally {
      vi.useRealTimers();
    }
  });
});
