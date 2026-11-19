import { useEffect, useState } from 'react';
import type { CatalogResponse } from '../core/catalog/types.js';
import { fetchCatalog } from './api.js';

export type CatalogLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; catalog: CatalogResponse };

/** Loads the full catalog once on mount. */
export function useCatalog(): CatalogLoad {
  const [load, setLoad] = useState<CatalogLoad>({ status: 'loading' });

  useEffect(() => {
    const controller = new AbortController();
    fetchCatalog(controller.signal)
      .then((catalog) => setLoad({ status: 'ready', catalog }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, []);

  return load;
}
