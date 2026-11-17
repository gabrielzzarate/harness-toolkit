import type { CatalogResponse } from '../core/catalog/types.js';

export async function fetchCatalog(signal?: AbortSignal): Promise<CatalogResponse> {
  const res = await fetch('/api/catalog', { signal });
  if (!res.ok) throw new Error(`Catalog request failed (${res.status})`);
  return res.json() as Promise<CatalogResponse>;
}
