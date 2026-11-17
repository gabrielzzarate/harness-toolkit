import type { CatalogResponse } from '../core/catalog/types.js';
import type { Dashboard } from '../core/dashboard/resolver.js';

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogResponse> {
  const res = await fetch('/api/catalog', { signal });
  if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
  return res.json() as Promise<CatalogResponse>;
}

export async function fetchDashboard(signal?: AbortSignal): Promise<Dashboard> {
  const res = await fetch('/api/dashboard', { signal });
  if (!res.ok) throw new Error(`Dashboard request failed (${res.status})`);
  return res.json() as Promise<Dashboard>;
}

/** Favorites or unfavorites an item. Resolves with the updated dashboard. */
export async function setFavorite(id: string, favorite: boolean): Promise<Dashboard> {
  const res = await fetch(`/api/favorites/${encodeURIComponent(id)}`, {
    method: favorite ? 'PUT' : 'DELETE',
  });
  if (!res.ok) throw new Error(`Favorite request failed (${res.status})`);
  return res.json() as Promise<Dashboard>;
}
