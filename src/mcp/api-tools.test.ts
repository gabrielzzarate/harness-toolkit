import { randomBytes } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { gunzipSync } from 'node:zlib';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { CatalogResponse } from '../core/catalog/types.js';
import { createApp } from '../server/app.js';
import { createEventHub, type EventHub } from '../server/events.js';
import { CHUNK, createApiTools, type ApiResult } from './api-tools.js';
import type { Tool } from './protocol.js';

let tmp: string;
let hub: EventHub;
let tools: Tool[];
const run = (name: string, args: Record<string, unknown>) =>
  tools.find((t) => t.name === name)!.run(args) as Promise<ApiResult>;

async function skill(name: string, body = 'Body') {
  await mkdir(join(tmp, 'claude', 'skills', name), { recursive: true });
  await writeFile(join(tmp, 'claude', 'skills', name, 'SKILL.md'), `---\nname: ${name}\ndescription: ${name}\n---\n${body}\n`);
}

beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-mcp-'));
  await skill('grill-me');
  hub = createEventHub();
  tools = createApiTools(createApp({ claudeDir: join(tmp, 'claude'), statePath: join(tmp, 'state.json'), hub }), hub);
});

afterEach(async () => {
  hub.close();
  await rm(tmp, { recursive: true, force: true });
});

describe('MCP API tools', () => {
  it('marks reads read-only and writes not', () => {
    const readOnly = Object.fromEntries(tools.map((t) => [t.name, t.annotations?.readOnlyHint]));
    expect(readOnly).toEqual({ api_get: true, api_send: false, api_more: true, changes: true });
  });

  it('answers a GET with the status and the JSON body', async () => {
    const result = await run('api_get', { path: '/api/catalog' });
    expect(result).toMatchObject({ status: 200, encoding: 'utf8', done: true });
    expect(result.contentType).toMatch(/application\/json/);
    const catalog = JSON.parse(result.body) as CatalogResponse;
    expect(catalog.items.map((item) => item.displayName)).toEqual(['grill-me']);
  });

  it('passes API errors through as the status, not a tool failure', async () => {
    const result = await run('api_get', { path: '/api/items/nope' });
    expect(result.status).toBe(404);
  });

  it('writes state through api_send and reports it in changes', async () => {
    const before = await run('changes', {});
    expect(before).toEqual({ 'catalog-changed': null, 'state-changed': null });
    const created = await run('api_send', { method: 'POST', path: '/api/sections', body: JSON.stringify({ name: 'Daily' }) });
    expect(created.status).toBe(201);
    const after = (await run('changes', {})) as unknown as Record<string, string | null>;
    expect(after['state-changed']).toEqual(expect.any(String));
  });

  it('splits a large body into gzip pieces that api_more continues', async () => {
    for (let i = 0; i < 40; i++) await skill(`big-${i}`, randomBytes(10_000).toString('hex'));
    const first = await run('api_get', { path: '/api/catalog' });
    expect(first.encoding).toBe('gzip-base64');
    expect(first.done).toBe(false);
    let encoded = first.body;
    let piece = first;
    while (!piece.done) {
      piece = await run('api_more', { id: first.id, offset: encoded.length });
      expect(piece.body.length).toBeLessThanOrEqual(CHUNK);
      encoded += piece.body;
    }
    const catalog = JSON.parse(gunzipSync(Buffer.from(encoded, 'base64')).toString('utf8')) as CatalogResponse;
    expect(catalog.items).toHaveLength(41);
  });

  it('refuses paths outside the API and the event stream', async () => {
    await expect(run('api_get', { path: '/etc/passwd' })).rejects.toThrow(/\/api\//);
    await expect(run('api_get', { path: '/api/events' })).rejects.toThrow(/changes/);
    await expect(run('api_send', { method: 'GET', path: '/api/catalog' })).rejects.toThrow(/Unsupported method/);
  });
});
