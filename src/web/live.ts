import { useEffect, useRef, useState } from 'react';

/**
 * Live updates (#12): one EventSource on `/api/events`, shared by the whole
 * tab. The server sends `catalog-changed` when ~/.claude changes and
 * `state-changed` after any favorites/sections mutation (from any tab).
 *
 * EventSource reconnects on its own. Events sent while disconnected are not
 * replayed, so every listener also fires when a lost connection comes back.
 */
export type LiveEventName = 'catalog-changed' | 'state-changed';

const EVENTS: LiveEventName[] = ['catalog-changed', 'state-changed'];
/** If the browser gives up on the stream (e.g. a proxy error during a server restart), retry after this. */
const REOPEN_MS = 3_000;

const listeners = new Map<LiveEventName, Set<() => void>>(EVENTS.map((name) => [name, new Set()]));
let source: EventSource | undefined;
let everOpened = false;
/** Set by the artifact build, where the API runs in this page and there is no event stream. */
let inPage: ((fire: (name: LiveEventName) => void) => void) | undefined;
let inPageConnected = false;

/**
 * Takes events straight from an in-page source instead of `/api/events`.
 * Call it before the UI renders.
 */
export function useInPageEvents(subscribe: (fire: (name: LiveEventName) => void) => void): void {
  inPage = subscribe;
}

function fire(name: LiveEventName) {
  for (const listener of [...listeners.get(name)!]) listener();
}

function connect() {
  if (inPage) {
    if (!inPageConnected) inPage(fire);
    inPageConnected = true;
    return;
  }
  if (source || typeof EventSource === 'undefined') return;
  const es = new EventSource('/api/events');
  source = es;
  for (const name of EVENTS) es.addEventListener(name, () => fire(name));
  es.addEventListener('open', () => {
    // A reconnect: we may have missed events, so treat it as both.
    if (everOpened) EVENTS.forEach(fire);
    everOpened = true;
  });
  es.addEventListener('error', () => {
    if (es.readyState !== EventSource.CLOSED) return; // Reconnecting by itself.
    es.close();
    source = undefined;
    setTimeout(connect, REOPEN_MS);
  });
}

/** Calls `callback` on every `name` event. Opens the shared connection on first use. */
export function useLiveEvent(name: LiveEventName, callback: () => void): void {
  const latest = useRef(callback);
  latest.current = callback;
  useEffect(() => {
    connect();
    const listener = () => latest.current();
    const set = listeners.get(name)!;
    set.add(listener);
    return () => {
      set.delete(listener);
    };
  }, [name]);
}

/** A counter that goes up on every `name` event: use it as an effect dependency to refetch. */
export function useLiveVersion(name: LiveEventName): number {
  const [version, setVersion] = useState(0);
  useLiveEvent(name, () => setVersion((v) => v + 1));
  return version;
}
