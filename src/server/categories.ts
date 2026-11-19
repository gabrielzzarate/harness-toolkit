import { Hono } from 'hono';
import { CATEGORIES, type CategoriesResponse, type CategoryUpdateResponse } from '../core/categories/categories.js';
import type { CatalogItem } from '../core/catalog/types.js';
import { clearCategoryOverride, setCategoryOverride, StateOperationError } from '../core/state/operations.js';
import { StateVersionError, type StateStore } from '../core/state/store.js';
import { readBody } from './favorites.js';

export interface CategoryRoutesOptions {
  store: StateStore;
  /** The current catalog. */
  items: () => Promise<CatalogItem[]>;
  /**
   * Called after an override is saved or cleared: rescan, so the cached
   * catalog (and `catalog-changed`) carries the new category, and announce
   * `state-changed`. Resolves once the catalog is fresh.
   */
  onChange: () => Promise<void>;
}

/**
 * Task categories (#30). IDs in paths are URL-encoded catalog item IDs.
 *
 *   GET    /api/categories        { categories: [{ id, label }] } in display order
 *   PUT    /api/categories/:id    body: { category }   override the item's category
 *   DELETE /api/categories/:id    back to frontmatter or the automatic guess
 *
 * Both mutations respond `{ item }`: the item as the refreshed catalog has it
 * (`null` if it's no longer in the catalog). Errors: 400 unknown category or
 * bad body, 404 unknown item (PUT only), 409 a state file from a newer version.
 */
export function categoryRoutes({ store, items, onChange }: CategoryRoutesOptions): Hono {
  const app = new Hono();

  async function respond(id: string): Promise<CategoryUpdateResponse> {
    await onChange();
    return { item: (await items()).find((item) => item.id === id) ?? null };
  }

  app.get('/api/categories', (c) => c.json({ categories: [...CATEGORIES] } satisfies CategoriesResponse));

  app.put('/api/categories/:id', async (c) => {
    const id = c.req.param('id');
    const { category } = await readBody(c);
    if (typeof category !== 'string') throw new StateOperationError('invalid', '"category" must be a string');
    if (!(await items()).some((item) => item.id === id)) {
      throw new StateOperationError('not-found', `No catalog item with ID ${id}`);
    }
    await store.update((state) => setCategoryOverride(state, id, category));
    return c.json(await respond(id));
  });

  app.delete('/api/categories/:id', async (c) => {
    const id = c.req.param('id');
    await store.update((state) => clearCategoryOverride(state, id));
    return c.json(await respond(id));
  });

  app.onError((err, c) => {
    if (err instanceof StateOperationError) {
      return c.json({ error: err.message }, err.code === 'not-found' ? 404 : err.code === 'conflict' ? 409 : 400);
    }
    if (err instanceof StateVersionError) return c.json({ error: err.message }, 409);
    console.error(err);
    return c.json({ error: 'Internal server error' }, 500);
  });

  return app;
}
