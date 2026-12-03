import { CatalogGrid } from './CatalogGrid.js';
import { refreshProjects, useProjects } from './projects.js';
import { useCatalog } from './useCatalog.js';

export function CatalogPage() {
  const { projects, refreshing, version } = useProjects();
  const load = useCatalog(version);
  if (load.status === 'loading') return <p className="muted">Scanning…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;
  const warnings = load.catalog.warnings ?? [];
  return (
    <>
      <div className="catalog-toolbar">
        {warnings.length > 0 ? (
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
        ) : (
          <span />
        )}
        <button
          type="button"
          className="catalog-refresh"
          onClick={() => void refreshProjects()}
          disabled={refreshing}
          title="Rediscover projects from your prompt history and rescan their .claude folders"
        >
          {refreshing ? 'Refreshing…' : '↻ Refresh projects'}
        </button>
      </div>
      <CatalogGrid items={load.catalog.items} projects={projects} />
    </>
  );
}
