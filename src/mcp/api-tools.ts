import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import type { Hono } from 'hono';
import type { EventHub, LiveEventName } from '../server/events.js';
import type { Tool } from './protocol.js';

/** Responses longer than this go gzipped and base64-encoded, in pieces of this size. */
export const CHUNK = 256 * 1024;
const KEEP_MS = 60_000;
const ORIGIN = 'http://harness-toolkit.local';
const WRITE_METHODS = ['POST', 'PUT', 'PATCH', 'DELETE'] as const;

/**
 * What `api_get`, `api_send` and `api_more` return: one HTTP response from the
 * API, or a piece of one. A large body comes as gzip in base64, split across
 * calls: fetch the rest with `api_more` until `done`.
 */
export interface ApiResult extends Record<string, unknown> {
  status: number;
  contentType: string;
  encoding: 'utf8' | 'gzip-base64';
  body: string;
  done: boolean;
  /** Pass to `api_more` with the next `offset` while not `done`. */
  id?: string;
}

/**
 * The app's HTTP API as MCP tools, for the Claude desktop app to call on the
 * page's behalf. Reads and writes are separate tools so the app can tell them
 * apart: it may ask the person to confirm a call that isn't read-only.
 */
export function createApiTools(app: Hono, hub: EventHub): Tool[] {
  const pending = new Map<string, { encoded: string; status: number; contentType: string; at: number }>();
  const lastEvent: Record<LiveEventName, string | null> = { 'catalog-changed': null, 'state-changed': null };
  hub.subscribe({ send: (event) => (lastEvent[event.event] = event.data), end: () => {} });

  async function call(method: string, path: unknown, body?: unknown): Promise<ApiResult> {
    if (typeof path !== 'string' || !path.startsWith('/api/')) throw new Error('"path" must start with /api/');
    if (path === '/api/events') throw new Error('/api/events is a stream; use the "changes" tool');
    if (body !== undefined && typeof body !== 'string') throw new Error('"body" must be a string');
    const response = await app.fetch(
      new Request(ORIGIN + path, {
        method,
        body,
        headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
      }),
    );
    const text = await response.text();
    const status = response.status;
    const contentType = response.headers.get('Content-Type') ?? 'application/octet-stream';
    if (text.length <= CHUNK) return { status, contentType, encoding: 'utf8', body: text, done: true };

    const encoded = gzipSync(text).toString('base64');
    const id = randomUUID();
    const now = Date.now();
    for (const [key, entry] of pending) if (now - entry.at > KEEP_MS) pending.delete(key);
    pending.set(id, { encoded, status, contentType, at: now });
    return piece(id, 0);
  }

  function piece(id: string, offset: number): ApiResult {
    const entry = pending.get(id);
    if (!entry) throw new Error(`No pending response ${id}; request it again`);
    const body = entry.encoded.slice(offset, offset + CHUNK);
    const done = offset + CHUNK >= entry.encoded.length;
    if (done) pending.delete(id);
    return { status: entry.status, contentType: entry.contentType, encoding: 'gzip-base64', body, done, id };
  }

  const pathSchema = { type: 'string', description: 'API path with query string, starting with /api/.' };
  return [
    {
      name: 'api_get',
      description: 'GET one harness-toolkit API path, such as /api/catalog. Returns the HTTP status and body.',
      inputSchema: { type: 'object', properties: { path: pathSchema }, required: ['path'], additionalProperties: false },
      annotations: { readOnlyHint: true },
      run: async ({ path }) => call('GET', path),
    },
    {
      name: 'api_send',
      description:
        'Send a write to the harness-toolkit API: favorites, sections, workflows, categories, settings. ' +
        'Changes only ~/.config/harness-toolkit/state.json.',
      inputSchema: {
        type: 'object',
        properties: {
          method: { type: 'string', enum: [...WRITE_METHODS] },
          path: pathSchema,
          body: { type: 'string', description: 'JSON request body.' },
        },
        required: ['method', 'path'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: false, destructiveHint: false },
      run: async ({ method, path, body }) => {
        if (!WRITE_METHODS.includes(method as (typeof WRITE_METHODS)[number])) throw new Error(`Unsupported method ${String(method)}`);
        return call(method as string, path, body);
      },
    },
    {
      name: 'api_more',
      description: 'The next piece of a large api_get or api_send response.',
      inputSchema: {
        type: 'object',
        properties: { id: { type: 'string' }, offset: { type: 'number' } },
        required: ['id', 'offset'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true },
      run: async ({ id, offset }) => piece(String(id), Number(offset)),
    },
    {
      name: 'changes',
      description:
        'When ~/.claude last changed (catalog-changed) and when favorites or settings last changed (state-changed), ' +
        'as ISO times or null. Poll it to know when to refetch.',
      inputSchema: { type: 'object', properties: {}, additionalProperties: false },
      annotations: { readOnlyHint: true },
      run: async () => ({ ...lastEvent }),
    },
  ];
}
