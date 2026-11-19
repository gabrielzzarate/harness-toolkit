import { Hono } from 'hono';
import { describe, expect, it } from 'vitest';
import { createEventHub, eventStream } from './events.js';

async function readUntil(reader: ReadableStreamDefaultReader<Uint8Array>, text: string): Promise<string> {
  const decoder = new TextDecoder();
  let received = '';
  while (!received.includes(text)) {
    const { value, done } = await reader.read();
    if (done) throw new Error(`Stream ended before "${text}"; got ${JSON.stringify(received)}`);
    received += decoder.decode(value, { stream: true });
  }
  return received;
}

describe('eventStream', () => {
  it('streams published events and ends every stream when the hub closes', async () => {
    const hub = createEventHub();
    const app = new Hono().get('/api/events', eventStream(hub));
    const res = await app.request('/api/events');
    expect(res.headers.get('content-type')).toBe('text/event-stream');
    const reader = res.body!.getReader();
    await readUntil(reader, ': connected');
    expect(hub.size).toBe(1);

    hub.publish({ event: 'catalog-changed', data: '2026-01-01T00:00:00.000Z' });
    const text = await readUntil(reader, '\n\n');
    expect(text).toContain('event: catalog-changed\ndata: 2026-01-01T00:00:00.000Z\n\n');

    hub.close();
    while (!(await reader.read()).done) {
      // Drain until the server ends the stream.
    }
    expect(hub.size).toBe(0);
  });
});
