import { statSync, watch, type FSWatcher } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';

/** Something to watch: a folder (optionally everything below it) or a single file. */
export interface WatchTarget {
  path: string;
  /** For a folder: also report changes in its subfolders. Ignored for files. */
  recursive?: boolean;
}

export interface PathWatcherOptions {
  /** Called for every relevant change, with the changed path (or the watched folder if unknown). */
  onChange: (path: string) => void;
  /**
   * Folders that may be watched as an *anchor*: the parent of a target, so the
   * target being created, deleted, or replaced is noticed. Anchors stay inside
   * these roots (watching e.g. your home folder would be noisy), except that a
   * missing root is anchored on its parent, filtered to the root's name only.
   */
  anchorRoots: string[];
  /** Changes below a folder target whose relative path matches are dropped. */
  ignore?: (relativePath: string) => boolean;
}

export interface PathWatcher {
  /**
   * Makes the set of OS watches match `targets`: adds missing ones, drops
   * unneeded ones, and replaces any whose folder was deleted or swapped since
   * it was watched. Missing targets are covered by an anchor on their nearest
   * existing ancestor inside the anchor roots, so they're picked up when they
   * appear (call `update` again after a change to start watching them).
   */
  update(targets: WatchTarget[]): void;
  /** The folders currently watched, for logs and tests. */
  watched(): string[];
  close(): void;
}

/** Version-control and dependency folders change a lot and never affect the catalog. */
export function defaultIgnore(relativePath: string): boolean {
  const segments = relativePath.split(/[\\/]/);
  return segments.some((s) => s === '.git' || s === 'node_modules') || segments.at(-1) === '.DS_Store';
}

/** What one OS watch on a folder reports: everything, or only some direct children. */
interface Spec {
  dir: string;
  recursive: boolean;
  /** `undefined` means every change; otherwise only these direct child names. */
  names?: Set<string>;
}

interface Active {
  spec: Spec;
  watcher: FSWatcher;
  /** Identity of the folder when it was watched, to notice it being replaced. */
  identity: string;
}

/**
 * A set of `fs.watch` handles kept in sync with a list of targets. Files are
 * watched through their parent folder (filtered to the file's name) so
 * editors' write-to-temp-then-rename saves are seen. Recursive watching uses
 * Node's native support (FSEvents on macOS, inotify on Linux, Node >= 20).
 */
export function createPathWatcher({ onChange, anchorRoots, ignore = defaultIgnore }: PathWatcherOptions): PathWatcher {
  const active = new Map<string, Active>();
  let closed = false;

  function handle(spec: Spec, filename: string | Buffer | null) {
    if (closed) return;
    const name = filename == null ? undefined : filename.toString();
    if (name === undefined) return onChange(spec.dir);
    if (spec.names) {
      if (!spec.names.has(name.split(/[\\/]/)[0]!)) return;
    } else if (ignore(name)) {
      return;
    }
    onChange(join(spec.dir, name));
  }

  function open(spec: Spec): Active | undefined {
    const identity = identityOf(spec.dir);
    if (!identity) return undefined;
    try {
      const watcher = watch(spec.dir, { recursive: spec.recursive, persistent: true }, (_event, filename) =>
        handle(entry.spec, filename),
      );
      const entry: Active = { spec, watcher, identity };
      watcher.on('error', () => {
        // Usually the folder was deleted. Drop the handle and let a rescan re-plan.
        watcher.close();
        if (active.get(keyOf(entry.spec)) === entry) active.delete(keyOf(entry.spec));
        if (!closed) onChange(spec.dir);
      });
      return entry;
    } catch {
      // Vanished between stat and watch, or not watchable (permissions, limits).
      return undefined;
    }
  }

  return {
    update(targets) {
      if (closed) return;
      const wanted = planWatches(targets, anchorRoots.map((root) => resolve(root)));
      for (const [key, entry] of active) {
        const next = wanted.get(key);
        if (!next || identityOf(entry.spec.dir) !== entry.identity) {
          entry.watcher.close();
          active.delete(key);
        }
      }
      for (const [key, spec] of wanted) {
        const existing = active.get(key);
        if (existing) {
          existing.spec = spec; // Same folder; only the name filter may have changed.
          continue;
        }
        const entry = open(spec);
        if (entry) active.set(key, entry);
      }
    },
    watched: () =>
      [...active.values()].map(({ spec }) =>
        spec.names ? `${spec.dir} [${[...spec.names].sort().join(', ')}]` : `${spec.dir}${spec.recursive ? ' (recursive)' : ''}`,
      ),
    close() {
      closed = true;
      for (const entry of active.values()) entry.watcher.close();
      active.clear();
    },
  };
}

/** Turns targets into one spec per (folder, recursive) pair, merging name filters. */
function planWatches(targets: WatchTarget[], anchorRoots: string[]): Map<string, Spec> {
  const specs = new Map<string, Spec>();

  function add(dir: string, recursive: boolean, name?: string) {
    const key = keyOf({ dir, recursive });
    const existing = specs.get(key);
    if (!existing) {
      specs.set(key, { dir, recursive, names: name === undefined ? undefined : new Set([name]) });
    } else if (name === undefined) {
      existing.names = undefined;
    } else {
      existing.names?.add(name);
    }
  }

  /**
   * Watches the nearest existing ancestor of `path`, filtered to the next
   * segment toward it. If an anchor root itself is missing, its parent is
   * watched, filtered to just the root's name (e.g. `~/.claude` on a machine
   * where Claude Code hasn't run yet); nothing else in that parent is reported.
   */
  function anchor(path: string) {
    let child = path;
    let parent = dirname(path);
    while (parent !== child && anchorRoots.some((root) => isInside(root, child))) {
      if (kindOf(parent) === 'dir') return add(parent, false, basename(child));
      child = parent;
      parent = dirname(parent);
    }
  }

  for (const target of targets) {
    const path = resolve(target.path);
    if (kindOf(path) === 'dir') add(path, target.recursive ?? false);
    anchor(path);
  }
  return specs;
}

function keyOf(spec: Pick<Spec, 'dir' | 'recursive'>): string {
  return `${spec.recursive ? 'r' : 'n'}${sep}${spec.dir}`;
}

function kindOf(path: string): 'dir' | 'file' | undefined {
  try {
    const stats = statSync(path);
    return stats.isDirectory() ? 'dir' : stats.isFile() ? 'file' : undefined;
  } catch {
    return undefined;
  }
}

/** Device and inode of a folder, or undefined if it isn't one. */
function identityOf(dir: string): string | undefined {
  try {
    const stats = statSync(dir);
    return stats.isDirectory() ? `${stats.dev}:${stats.ino}` : undefined;
  } catch {
    return undefined;
  }
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
