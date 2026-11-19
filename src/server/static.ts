import { readFile } from 'node:fs/promises';
import { extname, join, normalize, sep } from 'node:path';
import type { Handler } from 'hono';

const MIME: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

/**
 * Serves files from the built SPA. Unknown paths get index.html so the
 * client-side router can handle them.
 */
export function serveSpa(webRoot: string): Handler {
  const root = normalize(webRoot + sep);

  return async (c) => {
    const requested = normalize(join(root, decodeURIComponent(c.req.path)));
    if (requested.startsWith(root) && extname(requested) !== '') {
      const file = await readFile(requested).catch(() => null);
      if (file) {
        const type = MIME[extname(requested)] ?? 'application/octet-stream';
        const cache = requested.includes(`${sep}assets${sep}`)
          ? 'public, max-age=31536000, immutable'
          : 'no-cache';
        return c.body(file, 200, { 'Content-Type': type, 'Cache-Control': cache });
      }
      // Client routes can contain dots too (e.g. an item ID like `foo.bar`),
      // so only a missing build asset is a real 404.
      if (c.req.path.startsWith('/assets/')) return c.text('Not found', 404);
    }
    const index = await readFile(join(root, 'index.html'), 'utf8');
    return c.html(index, 200, { 'Cache-Control': 'no-cache' });
  };
}
