import { useEffect, useState } from 'react';
import type { CatalogResponse } from '../core/catalog/types.js';
import { fetchCatalog } from './api.js';

export type CatalogLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; catalog: CatalogResponse };

/**
 * Loads the full catalog on mount, and again whenever `refreshKey` changes.
 * A refresh keeps showing the current catalog until the new one arrives.
 */
export function useCatalog(refreshKey: unknown = 0): CatalogLoad {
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
  }, [refreshKey]);

  return load;
}
