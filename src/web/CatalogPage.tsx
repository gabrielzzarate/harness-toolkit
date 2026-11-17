import { CatalogGrid } from './CatalogGrid.js';
import { useCatalog } from './useCatalog.js';

export function CatalogPage() {
  const load = useCatalog();
  if (load.status === 'loading') return <p className="muted">Scanning…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;
  return <CatalogGrid items={load.catalog.items} />;
}
