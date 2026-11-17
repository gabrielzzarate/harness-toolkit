import { useEffect, useState } from 'react';
import type { CatalogResponse } from '../core/catalog/types.js';
import { fetchCatalog } from './api.js';
import { CatalogGrid } from './CatalogGrid.js';

type Load =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; catalog: CatalogResponse };

export function App() {
  const [load, setLoad] = useState<Load>({ status: 'loading' });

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

  return (
    <div className="app">
      <header className="app-header">
        <h1>harness-toolkit</h1>
        {load.status === 'ready' && (
          <span className="muted">{load.catalog.items.length} items</span>
        )}
      </header>
      <main>
        {load.status === 'loading' && <p className="muted">Scanning…</p>}
        {load.status === 'error' && <p className="error">{load.message}</p>}
        {load.status === 'ready' && <CatalogGrid items={load.catalog.items} />}
      </main>
    </div>
  );
}
