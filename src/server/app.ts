import { join } from 'node:path';
import { Hono } from 'hono';
import { claudeConfigRoots, scanCatalogWithWarnings, type CatalogScan } from '../core/catalog/scanner.js';
import type { CatalogResponse } from '../core/catalog/types.js';
import { discoverProjects, readHistory, usageFromHistory } from '../core/history/reader.js';
import type { KnownProject, ProjectsResponse, UsageResponse } from '../core/history/types.js';
import { marketplaceFiles, readMarketplace, withTeamMarketplace } from '../core/marketplace/reader.js';
import { createStateStore } from '../core/state/store.js';
import {
  mergeWorkflowReads,
  personalWorkflowSources,
  readTeamWorkflows,
  withWorkflows,
} from '../core/workflows/reader.js';
import { withCategories } from '../core/categories/apply.js';
import { readPluginCategories } from '../core/marketplace/reader.js';
import { categoryOverridesOf } from '../core/state/operations.js';
import { categoryRoutes } from './categories.js';
import { createEventHub, eventStream, type EventHub } from './events.js';
import { favoriteRoutes } from './favorites.js';
import { createLiveCatalog } from './live-catalog.js';
import { settingsRoutes } from './settings.js';
import { serveSpa } from './static.js';
import { workflowRoutes } from './workflows.js';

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
  /**
   * Where live events go. The artifact build passes its own so the UI in the
   * same page can subscribe directly; the server creates one for SSE.
   */
  hub?: EventHub;
}

/** Builds the HTTP app: a JSON API under /api plus the built SPA. */
export function createApp({
  claudeDir,
  webRoot,
  statePath,
  historyFile,
  watch = false,
  signal,
  hub = createEventHub(),
}: AppOptions): Hono {
  const app = new Hono();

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
  // One store for every route, so its queue serializes all state writes.
  const store = createStateStore(statePath, { onWarning: (message) => console.warn(message) });
  const marketplaces = marketplaceFiles(claudeDir);
  const scan = async (): Promise<CatalogScan> => {
    const projectDirs = (await knownProjects()).map((project) => project.path);
    // An unreadable state file (say, from a newer version) just means no team
    // marketplace and no personal workflows in the catalog.
    const state = await store.read().catch(() => undefined);
    // The configured team marketplace (#13), or undefined when there is none.
    const setting = state?.teamMarketplace;
    const [catalog, team] = await Promise.all([
      scanCatalogWithWarnings({ ...roots, projectDirs }),
      setting ? readMarketplace({ ...setting, ...marketplaces }) : undefined,
    ]);
    // Team (#14) and personal (#15) workflows resolve their steps against
    // everything, team items and each other included.
    const workflows = mergeWorkflowReads(await readTeamWorkflows(team), {
      sources: personalWorkflowSources(state?.workflows, statePath),
      warnings: [],
    });
    return withWorkflows(withTeamMarketplace(catalog, team), workflows);
  };

  // Task categories (#30): applied to the composed scan, before caching, so
  // every consumer sees the same category. Overrides live in the state file.
  const categorized = async (): Promise<CatalogScan> => {
    const [scanned, state, pluginCategories] = await Promise.all([
      scan(),
      store.read().catch(() => undefined),
      readPluginCategories(marketplaces.knownMarketplacesFile),
    ]);
    return withCategories(scanned, { overrides: state && categoryOverridesOf(state), pluginCategories });
  };

  // The latest scan, kept in memory and rescanned when ~/.claude changes (#12).
  const catalog = createLiveCatalog({ claudeDir, scan: categorized, hub, watch });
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

  // Usage stats (#10): computed fresh from history and the current catalog on
  // every request, in memory only. Nothing from history is stored or logged.
  app.get('/api/usage', async (c) => {
    const [entries, { items }] = await Promise.all([readHistory(history), catalog.current()]);
    const body: UsageResponse = { ...usageFromHistory(entries, items), computedAt: new Date().toISOString() };
    return c.json(body);
  });

  app.route(
    '/',
    favoriteRoutes({
      statePath,
      store,
      scan: async () => (await catalog.current()).items,
      onStateChange: stateChanged,
    }),
  );
  // Changing the team marketplace changes what scan() returns, so rescan
  // (announcing catalog-changed) and tell other tabs the state moved.
  app.route(
    '/',
    settingsRoutes({
      store,
      ...marketplaces,
      onChange: async () => {
        await catalog.refresh();
        stateChanged();
      },
    }),
  );

  // Personal workflows (#15) are part of the catalog: rescan after each
  // change (announcing catalog-changed) and tell other tabs the state moved.
  app.route(
    '/',
    workflowRoutes({
      store,
      items: async () => (await catalog.current()).items,
      onChange: async () => {
        await catalog.refresh();
        stateChanged();
      },
    }),
  );

  // Category overrides (#30) change what the scan returns, like the settings.
  app.route(
    '/',
    categoryRoutes({
      store,
      items: async () => (await catalog.current()).items,
      onChange: async () => {
        await catalog.refresh();
        stateChanged();
      },
    }),
  );

  app.all('/api/*', (c) => c.json({ error: 'Not found' }, 404));

  if (webRoot) app.get('*', serveSpa(webRoot));
  return app;
}
