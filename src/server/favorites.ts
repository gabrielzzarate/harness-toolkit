import { homedir } from 'node:os';
import { Hono, type Context } from 'hono';
import type { CatalogItem } from '../core/catalog/types.js';
import { resolveDashboard, type Dashboard } from '../core/dashboard/resolver.js';
import {
  addFavorite,
  createSection,
  deleteSection,
  moveFavorite,
  moveSection,
  refreshSnapshots,
  removeFavorite,
  renameSection,
  snapshotOf,
  StateOperationError,
} from '../core/state/operations.js';
import { createStateStore, StateVersionError, type StateStore } from '../core/state/store.js';
import type { State } from '../core/state/types.js';

export interface FavoriteRoutesOptions {
  /** Path of the personal state file. */
  statePath: string;
  /** Returns the current catalog. */
  scan: () => Promise<CatalogItem[]>;
  /** The store to use, when other routes share it. Defaults to one opened on `statePath`. */
  store?: StateStore;
  /** Called after each successful mutation, to push `state-changed` to other tabs (#12). */
  onStateChange?: () => void;
}

/**
 * Dashboard, favorites, and section endpoints. Every mutation returns the
 * resolved dashboard so the UI can render it directly. IDs in paths are
 * URL-encoded. Positions are 0-based and clamped.
 *
 *   GET    /api/dashboard
 *   PUT    /api/favorites/:id          body (optional): { sectionId }
 *   PATCH  /api/favorites/:id          body: { sectionId, position? }   move a favorite
 *   DELETE /api/favorites/:id
 *   POST   /api/sections               body: { name }
 *   PATCH  /api/sections/:id           body: { name?, position? }       rename and/or reorder
 *   DELETE /api/sections/:id           its favorites move to the default section
 *
 * Errors: 400 bad body, 404 unknown favorite or section, 409 conflicting
 * request (deleting a non-empty default section) or a newer state file.
 */
export function favoriteRoutes({ statePath, scan, store: shared, onStateChange }: FavoriteRoutesOptions): Hono {
  const app = new Hono();
  // All state access goes through this store, which runs reads and writes
  // one at a time so concurrent clicks can't clobber the file.
  const store = shared ?? createStateStore(statePath, { onWarning: (message) => console.warn(message) });

  /**
   * Applies `change` to the state and responds with the resolved dashboard.
   * Every caller except `GET /api/dashboard` is a mutation and announces it.
   */
  async function respond(
    c: Context,
    change: (state: State, items: CatalogItem[]) => State,
    status: 200 | 201 = 200,
    mutation = true,
  ) {
    const items = await scan();
    // Keep each favorite's last-known snapshot current, for ghost cards.
    const state = await store.update((s) => change(refreshSnapshots(s, items), items));
    if (mutation) onStateChange?.();
    return c.json(resolveDashboard(state, items, { homeDir: homedir() }) satisfies Dashboard, status);
  }

  app.get('/api/dashboard', (c) => respond(c, (s) => s, 200, false));

  app.put('/api/favorites/:id', async (c) => {
    const id = c.req.param('id');
    const body = await readBody(c);
    const sectionId = optionalString(body, 'sectionId');
    return respond(c, (s, items) => {
      const item = items.find((candidate) => candidate.id === id);
      // A missing item can still be moved if it's already a favorite.
      const snapshot = item ? snapshotOf(item) : s.favorites[id]?.snapshot;
      if (!snapshot) throw new StateOperationError('not-found', `No catalog item with ID ${id}`);
      return addFavorite(s, id, snapshot, new Date(), sectionId);
    });
  });

  app.patch('/api/favorites/:id', async (c) => {
    const id = c.req.param('id');
    const body = await readBody(c);
    const sectionId = requiredString(body, 'sectionId');
    const position = optionalNumber(body, 'position');
    return respond(c, (s) => moveFavorite(s, id, sectionId, position));
  });

  app.delete('/api/favorites/:id', (c) => {
    const id = c.req.param('id');
    return respond(c, (s) => removeFavorite(s, id));
  });

  app.post('/api/sections', async (c) => {
    const name = requiredString(await readBody(c), 'name');
    return respond(c, (s) => createSection(s, name), 201);
  });

  app.patch('/api/sections/:id', async (c) => {
    const id = c.req.param('id');
    const body = await readBody(c);
    const name = optionalString(body, 'name');
    const position = optionalNumber(body, 'position');
    if (name === undefined && position === undefined) throw badRequest('Expected "name" and/or "position"');
    return respond(c, (s) => {
      let next = s;
      if (name !== undefined) next = renameSection(next, id, name);
      if (position !== undefined) next = moveSection(next, id, position);
      return next;
    });
  });

  app.delete('/api/sections/:id', (c) => {
    const id = c.req.param('id');
    return respond(c, (s) => deleteSection(s, id));
  });

  app.onError((err, c) => {
    if (err instanceof StateOperationError) {
      const status = err.code === 'not-found' ? 404 : err.code === 'conflict' ? 409 : 400;
      return c.json({ error: err.message }, status);
    }
    if (err instanceof StateVersionError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}

function badRequest(message: string): StateOperationError {
  return new StateOperationError('invalid', message);
}

/** The JSON body as an object; an empty body is `{}`. */
export async function readBody(c: Context): Promise<Record<string, unknown>> {
  const text = await c.req.text();
  if (!text.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(text);
  } catch {
    throw badRequest('Request body is not valid JSON');
  }
  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    throw badRequest('Request body must be a JSON object');
  }
  return body as Record<string, unknown>;
}

function optionalString(body: Record<string, unknown>, key: string): string | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'string') throw badRequest(`"${key}" must be a string`);
  return value;
}

function requiredString(body: Record<string, unknown>, key: string): string {
  const value = optionalString(body, key);
  if (value === undefined) throw badRequest(`"${key}" is required`);
  return value;
}

function optionalNumber(body: Record<string, unknown>, key: string): number | undefined {
  const value = body[key];
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'number' || !Number.isFinite(value)) throw badRequest(`"${key}" must be a number`);
  return value;
}
