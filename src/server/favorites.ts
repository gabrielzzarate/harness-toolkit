import { Hono } from 'hono';
import type { CatalogItem } from '../core/catalog/types.js';
import { resolveDashboard, type Dashboard } from '../core/dashboard/resolver.js';
import { addFavorite, refreshSnapshots, removeFavorite, snapshotOf } from '../core/state/operations.js';
import { createStateStore, StateVersionError } from '../core/state/store.js';

export interface FavoriteRoutesOptions {
  /** Path of the personal state file. */
  statePath: string;
  /** Returns the current catalog. */
  scan: () => Promise<CatalogItem[]>;
}

/**
 * Dashboard and favorites endpoints. Every mutation returns the resolved
 * dashboard so the UI can render it directly.
 *
 *   GET    /api/dashboard
 *   PUT    /api/favorites/:id   (ID URL-encoded; body ignored for now)
 *   DELETE /api/favorites/:id
 */
export function favoriteRoutes({ statePath, scan }: FavoriteRoutesOptions): Hono {
  const app = new Hono();
  // All state access goes through this store, which runs reads and writes
  // one at a time so concurrent clicks can't clobber the file.
  const store = createStateStore(statePath, { onWarning: (message) => console.warn(message) });

  app.get('/api/dashboard', async (c) => {
    const items = await scan();
    // Keep each favorite's last-known snapshot current, for ghost cards (#7).
    const state = await store.update((s) => refreshSnapshots(s, items));
    return c.json(resolveDashboard(state, items) satisfies Dashboard);
  });

  app.put('/api/favorites/:id', async (c) => {
    const id = c.req.param('id');
    const items = await scan();
    const item = items.find((candidate) => candidate.id === id);
    let unknown = false;
    const state = await store.update((s) => {
      if (item) return addFavorite(refreshSnapshots(s, items), id, snapshotOf(item));
      // Re-favoriting a missing item that's already a favorite is a no-op.
      if (!s.favorites[id]) unknown = true;
      return s;
    });
    if (unknown) return c.json({ error: `No catalog item with ID ${id}` }, 404);
    return c.json(resolveDashboard(state, items) satisfies Dashboard);
  });

  app.delete('/api/favorites/:id', async (c) => {
    const id = c.req.param('id');
    const items = await scan();
    const state = await store.update((s) => removeFavorite(s, id));
    return c.json(resolveDashboard(state, items) satisfies Dashboard);
  });

  app.onError((err, c) => {
    if (err instanceof StateVersionError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}
