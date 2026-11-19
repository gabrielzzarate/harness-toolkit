import { CatalogGrid } from './CatalogGrid.js';
import { useCatalog } from './useCatalog.js';

export function CatalogPage() {
  const load = useCatalog();
  if (load.status === 'loading') return <p className="muted">Scanning…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;
  const warnings = load.catalog.warnings ?? [];
  return (
    <>
      {warnings.length > 0 && (
        <details className="catalog-warnings">
          <summary>
            ⚠ {warnings.length} {warnings.length === 1 ? 'problem' : 'problems'} while scanning
          </summary>
          <ul>
            {warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </details>
      )}
      <CatalogGrid items={load.catalog.items} />
    </>
  );
}
