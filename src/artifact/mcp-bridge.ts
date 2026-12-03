import type { ApiResult } from '../mcp/api-tools.js';
import type { LiveEventName } from '../web/live.js';

/** The local server's name in claude_desktop_config.json, as the page addresses it. */
export const SERVER = 'host:harness-toolkit';

/** One call to a tool on {@link SERVER}, resolving to the tool's payload. */
export type CallTool = (tool: string, input: Record<string, unknown>) => Promise<unknown>;

const NO_BODY = new Set([204, 205, 304]);

/** Turns one API request into tool calls, and the answer back into a `Response`. */
export async function apiResponse(callTool: CallTool, method: string, path: string, body?: string): Promise<Response> {
  const first = (await (method === 'GET'
    ? callTool('api_get', { path })
    : callTool('api_send', { method, path, ...(body !== undefined && { body }) }))) as ApiResult;
  const headers = { 'Content-Type': first.contentType };
  if (NO_BODY.has(first.status)) return new Response(null, { status: first.status, headers });
  if (first.encoding === 'utf8') return new Response(first.body, { status: first.status, headers });

  let encoded = first.body;
  for (let piece = first; !piece.done; ) {
    piece = (await callTool('api_more', { id: first.id, offset: encoded.length })) as ApiResult;
    encoded += piece.body;
  }
  const bytes = Uint8Array.from(atob(encoded), (char) => char.charCodeAt(0));
  const text = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'));
  return new Response(text, { status: first.status, headers });
}

/**
 * Routes the UI's `fetch('/api/...')` calls to the local server through the
 * Claude desktop app, so src/web/api.ts works unchanged. A tool failure
 * rejects the fetch, as a network error would.
 */
export function routeApiToMcp(callTool: CallTool, target: typeof globalThis = globalThis): void {
  const realFetch = target.fetch.bind(target);
  target.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const path =
      typeof input === 'string' ? input : input instanceof URL ? input.pathname + input.search : undefined;
    if (!path?.startsWith('/api/')) return realFetch(input, init);
    const body = typeof init?.body === 'string' ? init.body : undefined;
    return apiResponse(callTool, (init?.method ?? 'GET').toUpperCase(), path, body).catch((err: unknown) => {
      const { code, message } = (err ?? {}) as { code?: string; message?: string };
      throw new Error(code ? `${code}: ${message ?? ''}` : String(message ?? err));
    });
  };
}

/**
 * Polls the server's `changes` tool and fires a live event when its answer
 * moves, standing in for the command-line version's event stream. Skips
 * while the page is hidden and checks right away when it gets focus.
 */
export function pollChanges(
  callTool: CallTool,
  fire: (name: LiveEventName) => void,
  { intervalMs = 3_000, target = globalThis }: { intervalMs?: number; target?: typeof globalThis } = {},
): () => void {
  let last: Record<string, string | null> | undefined;
  let busy = false;
  async function check() {
    if (busy || target.document?.visibilityState === 'hidden') return;
    busy = true;
    try {
      const next = (await callTool('changes', {})) as Record<LiveEventName, string | null>;
      if (last) for (const name of ['catalog-changed', 'state-changed'] as const) if (next[name] !== last[name]) fire(name);
      last = next;
    } catch {
      // A missed poll only delays the next refresh.
    } finally {
      busy = false;
    }
  }
  void check();
  const timer = setInterval(() => void check(), intervalMs);
  const onFocus = () => void check();
  target.addEventListener?.('focus', onFocus);
  return () => {
    clearInterval(timer);
    target.removeEventListener?.('focus', onFocus);
  };
}
