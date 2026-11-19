import { Hono } from 'hono';
import { claudeConfigRoots, scanCatalogWithWarnings } from '../core/catalog/scanner.js';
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

  // The one place that decides what gets scanned. Scans on every request for
  // now; live updates (#12) will cache the scan and refresh it when
  // ~/.claude changes.
  const roots = claudeConfigRoots(claudeDir);
  const scan = () => scanCatalogWithWarnings(roots);
  const scanItems = async () => (await scan()).items;

  app.get('/api/catalog', async (c) => {
    const { items, warnings } = await scan();
    const body: CatalogResponse = { items, scannedAt: new Date().toISOString(), warnings };
    return c.json(body);
  });

  // The ID arrives URL-encoded (it contains `:` and `/`); Hono decodes it.
  app.get('/api/items/:id', async (c) => {
    const id = c.req.param('id');
    const items = await scanItems();
    const item = items.find((candidate) => candidate.id === id);
    if (!item) return c.json({ error: `No catalog item with ID ${id}` }, 404);
    return c.json(item);
  });

  app.route('/', favoriteRoutes({ statePath, scan: scanItems }));

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (webRoot) app.get('*', serveSpa(webRoot));
  return app;
}
