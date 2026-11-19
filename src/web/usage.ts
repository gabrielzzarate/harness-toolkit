import { useEffect, useState } from 'react';
import type { UsageResponse } from '../core/history/types.js';
import { fetchUsage } from './api.js';
import { useLiveVersion } from './live.js';

export type UsageLoad =
  | { status: 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; usage: UsageResponse };

/**
 * Loads usage stats on mount, and again when the catalog changes (#12) so
 * new or removed items are reflected. The server recomputes them from prompt
 * history on every request. A refetch keeps showing the previous numbers.
 */
export function useUsage(): UsageLoad {
  const [load, setLoad] = useState<UsageLoad>({ status: 'loading' });
  const catalogVersion = useLiveVersion('catalog-changed');

  useEffect(() => {
    const controller = new AbortController();
    fetchUsage(controller.signal)
      .then((usage) => setLoad({ status: 'ready', usage }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [catalogVersion]);

  return load;
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600_000],
  ['month', 30 * 24 * 3600_000],
  ['week', 7 * 24 * 3600_000],
  ['day', 24 * 3600_000],
  ['hour', 3600_000],
  ['minute', 60_000],
];
const relativeFormat = new Intl.RelativeTimeFormat(undefined, { numeric: 'auto' });

/** `3 days ago`, `yesterday`, `just now`. */
export function relativeTime(timestamp: number, now = Date.now()): string {
  const elapsed = now - timestamp;
  for (const [unit, ms] of UNITS) {
    if (Math.abs(elapsed) >= ms) return relativeFormat.format(-Math.round(elapsed / ms), unit);
  }
  return 'just now';
}

/** Full local date and time, for a tooltip next to a relative time. */
export function absoluteTime(timestamp: number): string {
  return new Date(timestamp).toLocaleString();
}

export function uses(count: number): string {
  return `${count} use${count === 1 ? '' : 's'}`;
}
