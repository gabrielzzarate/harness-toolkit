import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Dashboard } from '../core/dashboard/resolver.js';
import { fetchDashboard, setFavorite } from './api.js';

export type DashboardLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; dashboard: Dashboard };

interface FavoritesValue {
  /** The resolved dashboard, shared by every view. */
  load: DashboardLoad;
  isFavorite(id: string): boolean;
  /** True while a favorite/unfavorite request for `id` is in flight. */
  isPending(id: string): boolean;
  toggle(id: string): Promise<void>;
}

const FavoritesContext = createContext<FavoritesValue | null>(null);

/**
 * Loads the dashboard once and keeps it current as favorites change, so the
 * dashboard and the catalog's stars always agree.
 */
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [load, setLoad] = useState<DashboardLoad>({ status: 'loading' });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [toggleError, setToggleError] = useState<string>();
  // Responses can arrive out of order; only the newest request's result wins.
  const latestRequest = useRef(0);
  const appliedRequest = useRef(0);

  useEffect(() => {
    const controller = new AbortController();
    fetchDashboard(controller.signal)
      .then((dashboard) => {
        if (appliedRequest.current === 0) setLoad({ status: 'ready', dashboard });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, []);

  const favoriteIds = useMemo(
    () => new Set(load.status === 'ready' ? load.dashboard.favoriteIds : []),
    [load],
  );

  const toggle = useCallback(
    async (id: string) => {
      const request = ++latestRequest.current;
      setPending((prev) => new Set(prev).add(id));
      setToggleError(undefined);
      try {
        const dashboard = await setFavorite(id, !favoriteIds.has(id));
        if (request > appliedRequest.current) {
          appliedRequest.current = request;
          setLoad({ status: 'ready', dashboard });
        }
      } catch (err) {
        setToggleError(err instanceof Error ? err.message : String(err));
      } finally {
        setPending((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [favoriteIds],
  );

  const value = useMemo<FavoritesValue>(
    () => ({
      load,
      isFavorite: (id) => favoriteIds.has(id),
      isPending: (id) => pending.has(id),
      toggle,
    }),
    [load, favoriteIds, pending, toggle],
  );

  return (
    <FavoritesContext.Provider value={value}>
      {children}
      {toggleError && (
        <p className="favorites-error" role="alert">
          {toggleError}
          <button type="button" onClick={() => setToggleError(undefined)} aria-label="Dismiss">
            ×
          </button>
        </p>
      )}
    </FavoritesContext.Provider>
  );
}

export function useFavorites(): FavoritesValue {
  const value = useContext(FavoritesContext);
  if (!value) throw new Error('useFavorites must be used inside <FavoritesProvider>');
  return value;
}
