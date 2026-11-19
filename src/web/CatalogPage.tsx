import { useCallback, useEffect, useRef, useState } from 'react';
import type { KnownProject } from '../core/history/types.js';
import { fetchProjects, rescanProjects } from './api.js';
import { CatalogGrid } from './CatalogGrid.js';
import { useCatalog } from './useCatalog.js';

/** Window-focus rescans closer together than this are skipped. */
const FOCUS_RESCAN_MIN_MS = 5_000;

/**
 * Projects aren't watched (PRD), so they're rescanned when you click
 * refresh or come back to the window: rediscover projects from history,
 * then refetch the catalog, which re-reads every project's `.claude/`.
 */
function useProjectRescan() {
  const [projects, setProjects] = useState<KnownProject[]>([]);
  const [refreshKey, setRefreshKey] = useState(0);
  const [refreshing, setRefreshing] = useState(false);
  const last = useRef(0);
  const inFlight = useRef(false);

  useEffect(() => {
    const controller = new AbortController();
    fetchProjects(controller.signal)
      .then((response) => setProjects(response.projects))
      .catch(() => {
        // The catalog still works without the project picker.
      });
    return () => controller.abort();
  }, []);

  const refresh = useCallback(async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    last.current = Date.now();
    setRefreshing(true);
    try {
      setProjects((await rescanProjects()).projects);
    } catch {
      // Still refetch the catalog: project folders are re-read on every scan.
    } finally {
      inFlight.current = false;
      setRefreshing(false);
      setRefreshKey((key) => key + 1);
    }
  }, []);

  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - last.current >= FOCUS_RESCAN_MIN_MS) void refresh();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, [refresh]);

  return { projects, refreshKey, refreshing, refresh };
}

export function CatalogPage() {
  const { projects, refreshKey, refreshing, refresh } = useProjectRescan();
  const load = useCatalog(refreshKey);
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
          onClick={() => void refresh()}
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
