import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Dashboard } from '../core/dashboard/resolver.js';
import * as api from './api.js';
import { fetchDashboard, setFavorite } from './api.js';
import { useLiveEvent } from './live.js';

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
  /** Favorites an item into a section, or moves an existing favorite there. */
  favoriteInto(id: string, sectionId: string): Promise<boolean>;
  /** Moves a favorite to `position` in a section, updating the UI right away. */
  moveFavorite(id: string, sectionId: string, position: number): Promise<boolean>;
  createSection(name: string): Promise<boolean>;
  renameSection(id: string, name: string): Promise<boolean>;
  /** Moves a section to `position`, updating the UI right away. */
  moveSection(id: string, position: number): Promise<boolean>;
  deleteSection(id: string): Promise<boolean>;
}

const FavoritesContext = createContext<FavoritesValue | null>(null);

/**
 * Loads the dashboard once and keeps it current as favorites and sections
 * change, so the dashboard and the catalog's stars always agree.
 */
export function FavoritesProvider({ children }: { children: ReactNode }) {
  const [load, setLoad] = useState<DashboardLoad>({ status: 'loading' });
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [error, setError] = useState<string>();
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

  /** Refetches the dashboard; applied only if no newer request has landed meanwhile. */
  const resync = useCallback(() => {
    const id = ++latestRequest.current;
    fetchDashboard()
      .then((dashboard) => {
        if (id > appliedRequest.current) {
          appliedRequest.current = id;
          setLoad({ status: 'ready', dashboard });
        }
      })
      .catch(() => {});
  }, []);

  // Live updates (#12): another tab changed favorites or sections, or the
  // catalog changed under the dashboard's cards.
  useLiveEvent('state-changed', resync);
  useLiveEvent('catalog-changed', resync);

  const favoriteIds = useMemo(
    () => new Set(load.status === 'ready' ? load.dashboard.favoriteIds : []),
    [load],
  );

  /**
   * Runs a dashboard mutation. `optimistic`, if given, is applied to the
   * shown dashboard immediately; the server's response then replaces it. On
   * failure the error is shown and the dashboard is refetched to resync.
   */
  const mutate = useCallback(
    async (request: () => Promise<Dashboard>, optimistic?: (dashboard: Dashboard) => Dashboard) => {
      const id = ++latestRequest.current;
      setError(undefined);
      if (optimistic) {
        setLoad((prev) => (prev.status === 'ready' ? { status: 'ready', dashboard: optimistic(prev.dashboard) } : prev));
      }
      try {
        const dashboard = await request();
        if (id > appliedRequest.current) {
          appliedRequest.current = id;
          setLoad({ status: 'ready', dashboard });
        }
        return true;
      } catch (err) {
        setError(err instanceof Error ? err.message : String(err));
        resync();
        return false;
      }
    },
    [resync],
  );

  const toggle = useCallback(
    async (id: string) => {
      setPending((prev) => new Set(prev).add(id));
      try {
        await mutate(() => setFavorite(id, !favoriteIds.has(id)));
      } finally {
        setPending((prev) => {
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }
    },
    [favoriteIds, mutate],
  );

  const value = useMemo<FavoritesValue>(
    () => ({
      load,
      isFavorite: (id) => favoriteIds.has(id),
      isPending: (id) => pending.has(id),
      toggle,
      favoriteInto: (id, sectionId) => mutate(() => api.favoriteInto(id, sectionId)),
      moveFavorite: (id, sectionId, position) =>
        mutate(
          () => api.moveFavorite(id, sectionId, position),
          (d) => withCardMoved(d, id, sectionId, position),
        ),
      createSection: (name) => mutate(() => api.createSection(name)),
      renameSection: (id, name) =>
        mutate(
          () => api.updateSection(id, { name }),
          (d) => ({ ...d, sections: d.sections.map((s) => (s.id === id ? { ...s, name: name.trim() } : s)) }),
        ),
      moveSection: (id, position) =>
        mutate(
          () => api.updateSection(id, { position }),
          (d) => withSectionMoved(d, id, position),
        ),
      deleteSection: (id) => mutate(() => api.deleteSection(id)),
    }),
    [load, favoriteIds, pending, toggle, mutate],
  );

  return (
    <FavoritesContext.Provider value={value}>
      {children}
      {error && (
        <p className="favorites-error" role="alert">
          {error}
          <button type="button" onClick={() => setError(undefined)} aria-label="Dismiss">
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

/** Client-side preview of a card move; mirrors the State Store's `moveFavorite`. */
function withCardMoved(dashboard: Dashboard, id: string, sectionId: string, position: number): Dashboard {
  const card = dashboard.sections.flatMap((s) => s.cards).find((c) => c.id === id);
  if (!card || !dashboard.sections.some((s) => s.id === sectionId)) return dashboard;
  const sections = dashboard.sections.map((s) => {
    const cards = s.cards.filter((c) => c.id !== id);
    if (s.id !== sectionId) return cards.length === s.cards.length ? s : { ...s, cards };
    cards.splice(Math.max(0, Math.min(position, cards.length)), 0, card);
    return { ...s, cards };
  });
  return { sections, favoriteIds: sections.flatMap((s) => s.cards.map((c) => c.id)) };
}

/** Client-side preview of a section move; mirrors the State Store's `moveSection`. */
function withSectionMoved(dashboard: Dashboard, id: string, position: number): Dashboard {
  const from = dashboard.sections.findIndex((s) => s.id === id);
  if (from === -1) return dashboard;
  const sections = [...dashboard.sections];
  const [moved] = sections.splice(from, 1);
  sections.splice(Math.max(0, Math.min(position, sections.length)), 0, moved!);
  return { sections, favoriteIds: sections.flatMap((s) => s.cards.map((c) => c.id)) };
}
