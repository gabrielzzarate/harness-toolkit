import type { PathWatcher, PathWatcherOptions, WatchTarget } from '../server/path-watcher.js';
import { defaultIgnore } from '../server/path-watcher.js';
import { hostFs } from './shims/host.js';

/**
 * Stands in for the server's `fs.watch` watcher in the artifact build, where
 * the desktop API has no file events. Every `intervalMs` it takes a cheap
 * fingerprint of the targets (modification times, sizes and entry names) and
 * calls `onChange` when it moved. Folders are walked down to `maxDepth` and
 * at most `maxEntries` paths per poll, skipping `.git` and `node_modules`, so
 * a big marketplace clone can't make a poll slow; deeper changes are still
 * picked up by the rescan the app does when its window gets focus.
 *
 * Polls pause while the window is hidden. Same interface as the server's
 * watcher, so `live-catalog.ts` uses it unchanged.
 */
export interface PollingOptions {
  intervalMs?: number;
  maxDepth?: number;
  maxEntries?: number;
  /** For tests: whether the page is visible. */
  isVisible?: () => boolean;
}

export function createPathWatcher(
  { onChange, ignore = defaultIgnore }: PathWatcherOptions,
  { intervalMs = 3_000, maxDepth = 4, maxEntries = 3_000, isVisible = defaultVisible }: PollingOptions = {},
): PathWatcher {
  let targets: WatchTarget[] = [];
  let last: Map<string, string> | undefined;
  let running = false;
  let closed = false;

  async function fingerprint(): Promise<Map<string, string>> {
    const fs = hostFs();
    const seen = new Map<string, string>();
    let budget = maxEntries;

    async function visit(path: string, rel: string, depth: number, recursive: boolean): Promise<void> {
      if (budget-- <= 0) return;
      let stats;
      try {
        stats = await fs.stat(path);
      } catch {
        seen.set(path, 'missing');
        return;
      }
      seen.set(path, `${stats.mtimeMs}:${stats.size}:${stats.isDirectory ? 'd' : 'f'}`);
      if (!stats.isDirectory || depth > maxDepth) return;
      let entries;
      try {
        entries = await fs.readdir(path);
      } catch {
        return;
      }
      seen.set(`${path}/`, entries.map((entry) => entry.name).sort().join('\0'));
      if (depth > 0 && !recursive) return;
      for (const entry of entries) {
        const childRel = rel ? `${rel}/${entry.name}` : entry.name;
        if (ignore(childRel)) continue;
        // A non-recursive folder target still notices its files being edited.
        if (!recursive && entry.isDirectory) continue;
        await visit(`${path}/${entry.name}`, childRel, depth + 1, recursive);
      }
    }

    for (const target of targets) await visit(target.path, '', 0, Boolean(target.recursive));
    return seen;
  }

  async function poll() {
    if (running || closed || !isVisible()) return;
    running = true;
    try {
      const next = await fingerprint();
      if (last && changedPath(last, next)) onChange(changedPath(last, next)!);
      last = next;
    } catch (err) {
      console.warn('File check failed:', err);
    } finally {
      running = false;
    }
  }

  const timer = setInterval(() => void poll(), intervalMs);

  return {
    update(nextTargets) {
      const before = JSON.stringify(targets);
      targets = [...nextTargets];
      // New targets: take a fresh baseline instead of reporting them as changes.
      if (JSON.stringify(targets) !== before) {
        last = undefined;
        void poll();
      }
    },
    watched: () => targets.map((target) => target.path),
    close() {
      closed = true;
      clearInterval(timer);
    },
  };
}

function changedPath(before: Map<string, string>, after: Map<string, string>): string | undefined {
  for (const [path, value] of after) if (before.get(path) !== value) return path.replace(/\/$/, '');
  for (const path of before.keys()) if (!after.has(path)) return path.replace(/\/$/, '');
  return undefined;
}

function defaultVisible(): boolean {
  return typeof document === 'undefined' || document.visibilityState !== 'hidden';
}
