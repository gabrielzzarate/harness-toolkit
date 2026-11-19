import type { CatalogScan } from '../core/catalog/scanner.js';
import type { CatalogItem } from '../core/catalog/types.js';
import { createCatalogCache, type CatalogCache } from './catalog-cache.js';
import type { EventHub } from './events.js';
import { createPathWatcher, type PathWatcher } from './path-watcher.js';
import { claudeWatchTargets } from './watch-targets.js';

export interface LiveCatalogOptions {
  /** The user-level Claude config dir. Only paths inside it are watched (plus plugin install paths and symlink targets). */
  claudeDir: string;
  /** Produces the whole catalog from every source. */
  scan: () => Promise<CatalogScan>;
  /** Receives `catalog-changed` when a rescan changes the catalog. */
  hub: EventHub;
  /** Watch the config dir and rescan on change. Off: the catalog changes only on `refresh()`. */
  watch: boolean;
}

export interface LiveCatalog extends Pick<CatalogCache, 'current' | 'refresh'> {
  close(): void;
}

/**
 * The catalog the API serves: the latest scan, kept in memory, rescanned
 * (debounced) when watched config files change, and announced over SSE when
 * the content actually changes.
 */
export function createLiveCatalog({ claudeDir, scan, hub, watch }: LiveCatalogOptions): LiveCatalog {
  let watcher: PathWatcher | undefined;
  let lastItems: CatalogItem[] = [];

  // Which paths to watch depends on the last scan (plugin install paths,
  // symlink targets), so the watch list is re-planned around every scan:
  // before it, so a folder that just appeared is watched before it's read,
  // and after it, for newly installed plugins and new symlinks.
  const syncWatches = async (items: CatalogItem[]) => {
    if (watcher) watcher.update(await claudeWatchTargets(claudeDir, items));
  };

  const cache = createCatalogCache({
    scan: async () => {
      await syncWatches(lastItems);
      const result = await scan();
      lastItems = result.items;
      await syncWatches(lastItems);
      return result;
    },
    onChange: (snapshot) => hub.publish({ event: 'catalog-changed', data: snapshot.scannedAt }),
  });

  if (watch) {
    watcher = createPathWatcher({ onChange: () => cache.schedule(), anchorRoots: [claudeDir] });
    // Scan up front: warms the cache and starts the watches.
    cache.refresh().catch((err) => console.error('Initial catalog scan failed:', err));
  }

  return {
    current: cache.current,
    refresh: cache.refresh,
    close() {
      cache.close();
      watcher?.close();
      watcher = undefined;
    },
  };
}
