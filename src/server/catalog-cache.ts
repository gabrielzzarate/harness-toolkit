import { createHash } from 'node:crypto';
import type { CatalogScan } from '../core/catalog/scanner.js';

/** The latest scan, as served by the API. */
export interface CatalogSnapshot extends CatalogScan {
  /** ISO time of the scan that produced this content. No-op rescans keep it. */
  scannedAt: string;
  /** Hash of the items and warnings, used to tell whether a rescan changed anything. */
  fingerprint: string;
}

export interface CatalogCacheOptions {
  /** Produces the whole catalog. Called once per (coalesced) refresh. */
  scan: () => Promise<CatalogScan>;
  /** Called after a rescan whose result differs from the previous one. Not called for the first scan. */
  onChange?: (snapshot: CatalogSnapshot) => void;
  /** Quiet period before a scheduled rescan runs. */
  debounceMs?: number;
  /** A steady stream of changes still rescans at least this often. */
  maxWaitMs?: number;
  /** Called when a scheduled rescan fails; the previous snapshot stays in place. */
  onError?: (err: unknown) => void;
}

export interface CatalogCache {
  /** The latest snapshot; scans first if there isn't one yet. */
  current(): Promise<CatalogSnapshot>;
  /**
   * Rescans now. If a scan is already running, waits for it and runs one more
   * afterwards (so the result reflects every change made before the call);
   * calls made meanwhile share that follow-up scan.
   */
  refresh(): Promise<CatalogSnapshot>;
  /** Asks for a rescan after `debounceMs` of quiet. Bursts of calls coalesce into one rescan. */
  schedule(): void;
  /** Cancels a pending scheduled rescan. */
  close(): void;
}

export const DEFAULT_DEBOUNCE_MS = 300;
export const DEFAULT_MAX_WAIT_MS = 2_000;

/** Keeps the latest catalog scan in memory and refreshes it on demand or after a debounce. */
export function createCatalogCache({
  scan,
  onChange,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  maxWaitMs = DEFAULT_MAX_WAIT_MS,
  onError = (err) => console.error('Catalog rescan failed:', err),
}: CatalogCacheOptions): CatalogCache {
  let latest: CatalogSnapshot | undefined;
  let running: Promise<CatalogSnapshot> | undefined;
  let queued: Promise<CatalogSnapshot> | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let burstStartedAt: number | undefined;
  let closed = false;

  async function runScan(): Promise<CatalogSnapshot> {
    const result = await scan();
    const fingerprint = catalogFingerprint(result);
    if (latest && latest.fingerprint === fingerprint) return latest;
    const previous = latest;
    latest = { ...result, scannedAt: new Date().toISOString(), fingerprint };
    if (previous) onChange?.(latest);
    return latest;
  }

  function start(): Promise<CatalogSnapshot> {
    const run = runScan().finally(() => {
      if (running === run) running = undefined;
    });
    running = run;
    return run;
  }

  function refresh(): Promise<CatalogSnapshot> {
    if (!running) return start();
    queued ??= running
      .catch(() => {})
      .then(() => {
        queued = undefined;
        return start();
      });
    return queued;
  }

  return {
    current: () => (latest ? Promise.resolve(latest) : refresh()),
    refresh,
    schedule() {
      if (closed) return;
      const now = Date.now();
      burstStartedAt ??= now;
      if (timer) clearTimeout(timer);
      const wait = Math.max(0, Math.min(debounceMs, burstStartedAt + maxWaitMs - now));
      timer = setTimeout(() => {
        timer = undefined;
        burstStartedAt = undefined;
        refresh().catch(onError);
      }, wait);
    },
    close() {
      closed = true;
      if (timer) clearTimeout(timer);
      timer = undefined;
    },
  };
}

/**
 * A cheap identity for a scan's content. The scanner sorts items, but
 * warnings arrive in whatever order the sources finished, so they're sorted
 * here.
 */
export function catalogFingerprint(scan: CatalogScan): string {
  return createHash('sha1')
    .update(JSON.stringify(scan.items))
    .update('\0')
    .update(JSON.stringify([...scan.warnings].sort()))
    .digest('hex');
}
