import type { CatalogItem, CatalogResponse } from '../core/catalog/types.js';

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
