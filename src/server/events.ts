import type { Context } from 'hono';
import { streamSSE } from 'hono/streaming';

/**
 * Server-sent events on `GET /api/events`:
 *
 *   event: catalog-changed   data: the new scan's ISO timestamp (`scannedAt`)
 *   event: state-changed     data: ISO time of the mutation
 *
 * Plus a `: heartbeat` comment every 25 s so proxies keep the connection
 * open. The UI refetches on each event; on reconnect it refetches anyway,
 * since events sent while it was away are not replayed.
 */
export type LiveEventName = 'catalog-changed' | 'state-changed';

export interface LiveEvent {
  event: LiveEventName;
  data: string;
}

interface Subscriber {
  send(event: LiveEvent): void;
  /** The hub is shutting down: finish the stream. */
  end(): void;
}

export interface EventHub {
  publish(event: LiveEvent): void;
  /** Returns the unsubscribe function. */
  subscribe(subscriber: Subscriber): () => void;
  /** Ends every open stream and refuses new ones. */
  close(): void;
  /** Number of open streams. */
  readonly size: number;
}

export function createEventHub(): EventHub {
  const subscribers = new Set<Subscriber>();
  let closed = false;
  return {
    publish(event) {
      for (const subscriber of subscribers) subscriber.send(event);
    },
    subscribe(subscriber) {
      if (closed) {
        subscriber.end();
        return () => {};
      }
      subscribers.add(subscriber);
      return () => subscribers.delete(subscriber);
    },
    close() {
      closed = true;
      for (const subscriber of [...subscribers]) subscriber.end();
      subscribers.clear();
    },
    get size() {
      return subscribers.size;
    },
  };
}

export const HEARTBEAT_MS = 25_000;

/** The `GET /api/events` handler: streams the hub's events until the client disconnects or the hub closes. */
export function eventStream(hub: EventHub, { heartbeatMs = HEARTBEAT_MS } = {}) {
  return (c: Context) =>
    streamSSE(c, async (stream) => {
      let finish!: () => void;
      const done = new Promise<void>((resolve) => (finish = resolve));
      const unsubscribe = hub.subscribe({
        send: (event) => void stream.writeSSE(event).catch(finish),
        end: () => finish(),
      });
      const heartbeat = setInterval(() => void stream.write(': heartbeat\n\n').catch(finish), heartbeatMs);
      stream.onAbort(() => finish());
      c.req.raw.signal.addEventListener('abort', () => finish(), { once: true });
      try {
        // Sends the headers right away and sets the browser's reconnect delay.
        await stream.write('retry: 2000\n: connected\n\n');
        await done;
      } finally {
        clearInterval(heartbeat);
        unsubscribe();
      }
    });
}
