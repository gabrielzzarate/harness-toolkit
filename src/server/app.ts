import { Hono } from 'hono';
import { scanCatalog } from '../core/catalog/scanner.js';
import type { CatalogResponse } from '../core/catalog/types.js';
import { favoriteRoutes } from './favorites.js';
import { serveSpa } from './static.js';

export interface AppOptions {
  /** The user-level Claude config dir to scan. */
  claudeDir: string;
  /** Directory holding the built SPA. Omit in dev, where Vite serves the UI. */
  webRoot?: string;
  /** Path of the personal state file (favorites, sections). */
  statePath: string;
}

/** Builds the HTTP app: a JSON API under /api plus the built SPA. */
export function createApp({ claudeDir, webRoot, statePath }: AppOptions): Hono {
  const app = new Hono();

  // Scans on every request for now. Live updates (#12) will cache the scan
  // and refresh it when ~/.claude changes.
  app.get('/api/catalog', async (c) => {
    const items = await scanCatalog({ userDir: claudeDir });
    const body: CatalogResponse = { items, scannedAt: new Date().toISOString() };
    return c.json(body);
  });

  // The ID arrives URL-encoded (it contains `:` and `/`); Hono decodes it.
  app.get('/api/items/:id', async (c) => {
    const id = c.req.param('id');
    const items = await scanCatalog({ userDir: claudeDir });
    const item = items.find((candidate) => candidate.id === id);
    if (!item) return c.json({ error: `No catalog item with ID ${id}` }, 404);
    return c.json(item);
  });

  app.route('/', favoriteRoutes({ statePath, scan: () => scanCatalog({ userDir: claudeDir }) }));

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (webRoot) app.get('*', serveSpa(webRoot));
  return app;
}
