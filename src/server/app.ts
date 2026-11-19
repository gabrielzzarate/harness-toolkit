import { join } from 'node:path';
import { Hono } from 'hono';
import { claudeConfigRoots, scanCatalogWithWarnings, type CatalogScan } from '../core/catalog/scanner.js';
import type { CatalogResponse } from '../core/catalog/types.js';
import { discoverProjects } from '../core/history/reader.js';
import type { KnownProject, ProjectsResponse } from '../core/history/types.js';
import { createEventHub, eventStream } from './events.js';
import { favoriteRoutes } from './favorites.js';
import { createLiveCatalog } from './live-catalog.js';
import { serveSpa } from './static.js';

export interface AppOptions {
  /** The user-level Claude config dir to scan. */
  claudeDir: string;
  /** Directory holding the built SPA. Omit in dev, where Vite serves the UI. */
  webRoot?: string;
  /** Path of the personal state file (favorites, sections). */
  statePath: string;
  /** Claude Code's prompt history, used to discover projects. Defaults to `<claudeDir>/history.jsonl`. */
  historyFile?: string;
  /**
   * Watch the config dir and push `catalog-changed` over SSE (#12). Off by
   * default so tests don't leave watchers running; the catalog is then
   * scanned on first use and refreshed only by a project rescan.
   */
  watch?: boolean;
  /** Aborting it stops the watchers and ends open event streams (clean shutdown). */
  signal?: AbortSignal;
}


/** Builds the HTTP app: a JSON API under /api plus the built SPA. */
export function createApp({ claudeDir, webRoot, statePath, historyFile, watch = false, signal }: AppOptions): Hono {
  const app = new Hono();
  const hub = createEventHub();

  // Projects come from prompt history. The list is discovered once and kept
  // in memory until a rescan; project folders themselves are re-read on
  // every scan but not watched (PRD: refresh button and window focus).
  const history = historyFile ?? join(claudeDir, 'history.jsonl');
  let projects: Promise<KnownProject[]> | undefined;
  const knownProjects = () => (projects ??= discoverProjects(history));
  const rescanProjects = () => (projects = discoverProjects(history));

  // The one place that decides what gets scanned. To add a catalog source,
  // scan it here and merge its items and warnings into the result; the cache,
  // watcher, and SSE events pick it up with no other change.
  const roots = claudeConfigRoots(claudeDir);
  const scan = async (): Promise<CatalogScan> => {
    const projectDirs = (await knownProjects()).map((project) => project.path);
    return scanCatalogWithWarnings({ ...roots, projectDirs });
  };

  // The latest scan, kept in memory and rescanned when ~/.claude changes (#12).
  const catalog = createLiveCatalog({ claudeDir, scan, hub, watch });
  const stateChanged = () => hub.publish({ event: 'state-changed', data: new Date().toISOString() });
  signal?.addEventListener('abort', () => {
    catalog.close();
    hub.close();
  });

  app.get('/api/events', eventStream(hub));

  app.get('/api/projects', async (c) => c.json({ projects: await knownProjects() } satisfies ProjectsResponse));
  // Projects aren't watched; a rescan rediscovers them and refreshes the
  // catalog, which announces `catalog-changed` if anything moved.
  app.post('/api/projects/rescan', async (c) => {
    const found = await rescanProjects();
    await catalog.refresh();
    return c.json({ projects: found } satisfies ProjectsResponse);
  });

  app.get('/api/catalog', async (c) => {
    const { items, warnings, scannedAt } = await catalog.current();
    const body: CatalogResponse = { items, scannedAt, warnings };
    return c.json(body);
  });

  // The ID arrives URL-encoded (it contains `:` and `/`); Hono decodes it.
  app.get('/api/items/:id', async (c) => {
    const id = c.req.param('id');
    const { items } = await catalog.current();
    const item = items.find((candidate) => candidate.id === id);
    if (!item) return c.json({ error: `No catalog item with ID ${id}` }, 404);
    return c.json(item);
  });

  app.route(
    '/',
    favoriteRoutes({ statePath, scan: async () => (await catalog.current()).items, onStateChange: stateChanged }),
  );

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (webRoot) app.get('*', serveSpa(webRoot));
  return app;
}
