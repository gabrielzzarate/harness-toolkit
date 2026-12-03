import type { Hono } from 'hono';

/** The origin requests to the in-page API are given; nothing is sent over the network. */
const ORIGIN = 'http://harness-toolkit.local';

/**
 * Routes the UI's `fetch('/api/...')` calls to the Hono app running in this
 * page, so src/web/api.ts works unchanged. Every other request goes to the
 * real `fetch`.
 */
export function routeApiToApp(app: Hono, target: typeof globalThis = globalThis): void {
  const realFetch = target.fetch.bind(target);
  target.fetch = (input: RequestInfo | URL, init?: RequestInit) => {
    const path = typeof input === 'string' ? input : input instanceof URL ? input.pathname : undefined;
    if (path?.startsWith('/api/')) return Promise.resolve(app.fetch(new Request(ORIGIN + path, init)));
    return realFetch(input, init);
  };
}
