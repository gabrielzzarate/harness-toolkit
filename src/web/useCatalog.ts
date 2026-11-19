import { useEffect, useState } from 'react';
import type { CatalogResponse } from '../core/catalog/types.js';
import { fetchCatalog } from './api.js';
import { useLiveVersion } from './live.js';

export type CatalogLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; catalog: CatalogResponse };

/**
 * Loads the full catalog on mount, again whenever `refreshKey` changes, and
 * whenever the server reports `catalog-changed`. A refresh keeps showing the
 * current catalog until the new one arrives.
 */
export function useCatalog(refreshKey: unknown = 0): CatalogLoad {
  const [load, setLoad] = useState<CatalogLoad>({ status: 'loading' });
  const live = useLiveVersion('catalog-changed');

  useEffect(() => {
    const controller = new AbortController();
    fetchCatalog(controller.signal)
      .then((catalog) => setLoad({ status: 'ready', catalog }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [refreshKey, live]);

  return load;
}
