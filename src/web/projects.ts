import { useEffect, useSyncExternalStore } from 'react';
import type { KnownProject } from '../core/history/types.js';
import { fetchProjects, rescanProjects } from './api.js';

/** Window-focus rescans closer together than this are skipped. */
const FOCUS_RESCAN_MIN_MS = 5_000;

export interface ProjectsSnapshot {
  /** Projects discovered from prompt history. Empty until the first load. */
  projects: KnownProject[];
  /** A rescan is in flight. */
  refreshing: boolean;
  /** Goes up after every rescan, failed or not: use it to refetch the catalog. */
  version: number;
}

/**
 * Projects aren't watched (PRD story 46), so they're rescanned when you click
 * refresh or come back to the window, on any page. One store for the whole
 * tab: the server's rescan rediscovers projects from history, re-reads every
 * project's `.claude/`, and sends `catalog-changed` if anything moved, so
 * every page listening for it updates.
 */
let snapshot: ProjectsSnapshot = { projects: [], refreshing: false, version: 0 };
const subscribers = new Set<() => void>();
let loadStarted = false;
let lastRescan = 0;

function set(next: Partial<ProjectsSnapshot>) {
  snapshot = { ...snapshot, ...next };
  for (const notify of [...subscribers]) notify();
}

function subscribe(notify: () => void) {
  subscribers.add(notify);
  return () => {
    subscribers.delete(notify);
  };
}

function load() {
  if (loadStarted) return;
  loadStarted = true;
  fetchProjects()
    .then((response) => {
      // A rescan that already finished has the fresher list.
      if (snapshot.version === 0) set({ projects: response.projects });
    })
    .catch(() => {
      // The catalog still works without the project picker; retry next time.
      loadStarted = false;
    });
}

/** Rediscovers projects and rescans their `.claude/` folders. A call while one is in flight is ignored. */
export async function refreshProjects(): Promise<void> {
  if (snapshot.refreshing) return;
  lastRescan = Date.now();
  set({ refreshing: true });
  let projects = snapshot.projects;
  try {
    projects = (await rescanProjects()).projects;
  } catch {
    // Still bump the version: the catalog refetch re-reads project folders.
  }
  set({ projects, refreshing: false, version: snapshot.version + 1 });
}

/** The shared project list and rescan state. Loads the list on first use. */
export function useProjects(): ProjectsSnapshot {
  useEffect(load, []);
  return useSyncExternalStore(subscribe, () => snapshot);
}

/** Rescans projects whenever the window regains focus (throttled). Mount once, at the app root. */
export function useRescanProjectsOnFocus(): void {
  useEffect(() => {
    const onFocus = () => {
      if (Date.now() - lastRescan >= FOCUS_RESCAN_MIN_MS) void refreshProjects();
    };
    window.addEventListener('focus', onFocus);
    return () => window.removeEventListener('focus', onFocus);
  }, []);
}
