import type { CatalogItem, CatalogResponse } from '../core/catalog/types.js';
import type { Dashboard } from '../core/dashboard/resolver.js';
import type { ProjectsResponse } from '../core/history/types.js';

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogResponse> {
  const res = await fetch('/api/catalog', { signal });
  if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
  return res.json() as Promise<CatalogResponse>;
}

/** Thrown by `fetchItem` when the server has no item with that ID. */
export class ItemNotFoundError extends Error {
  constructor(id: string) {
    super(`No catalog item with ID ${id}`);
    this.name = 'ItemNotFoundError';
  }
}

export async function fetchItem(id: string, signal?: AbortSignal): Promise<CatalogItem> {
  const res = await fetch(`/api/items/${encodeURIComponent(id)}`, { signal });
  if (res.status === 404) throw new ItemNotFoundError(id);
  if (!res.ok) throw new Error(`Item request failed (${res.status})`);
  return res.json() as Promise<CatalogItem>;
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

/** Projects discovered from prompt history (#9). */
export async function fetchProjects(signal?: AbortSignal): Promise<ProjectsResponse> {
  const res = await fetch('/api/projects', { signal });
  if (!res.ok) throw new Error(`Projects request failed (${res.status})`);
  return res.json() as Promise<ProjectsResponse>;
}

/** Re-reads prompt history for new or deleted projects (#9). */
export async function rescanProjects(): Promise<ProjectsResponse> {
  const res = await fetch('/api/projects/rescan', { method: 'POST' });
  if (!res.ok) throw new Error(`Project rescan failed (${res.status})`);
  return res.json() as Promise<ProjectsResponse>;
}
