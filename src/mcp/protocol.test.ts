import { describe, expect, it } from 'vitest';
import { createMcpHandler, type Tool } from './protocol.js';

const echo: Tool = {
  name: 'echo',
  description: 'Echoes.',
  inputSchema: { type: 'object' },
  annotations: { readOnlyHint: true },
  run: async (args) => {
    if (args.fail) throw new Error('asked to fail');
    return { got: args };
  },
};
const handle = createMcpHandler([echo], { name: 'test', version: '1' });
const send = (message: unknown) => handle(JSON.stringify({ jsonrpc: '2.0', ...(message as object) }));

describe('MCP protocol handler', () => {
  it('negotiates a supported protocol version', async () => {
    const response = await send({ id: 1, method: 'initialize', params: { protocolVersion: '2025-03-26' } });
    expect(response).toMatchObject({ id: 1, result: { protocolVersion: '2025-03-26', serverInfo: { name: 'test' } } });
  });

  it('lists tools without their run function', async () => {
    const response = await send({ id: 2, method: 'tools/list' });
    expect(response).toEqual({
      jsonrpc: '2.0',
      id: 2,
      result: { tools: [{ name: 'echo', description: 'Echoes.', inputSchema: { type: 'object' }, annotations: { readOnlyHint: true } }] },
    });
  });

  it('returns a tool result as text and structured content', async () => {
    const response = await send({ id: 3, method: 'tools/call', params: { name: 'echo', arguments: { a: 1 } } });
    expect(response).toMatchObject({ result: { structuredContent: { got: { a: 1 } }, content: [{ type: 'text' }] } });
  });

  it('reports a failing tool as isError, not a protocol error', async () => {
    const response = await send({ id: 4, method: 'tools/call', params: { name: 'echo', arguments: { fail: true } } });
    expect(response).toMatchObject({ result: { isError: true, content: [{ text: 'asked to fail' }] } });
  });

  it('answers unknown methods and tools with errors, and notifications with nothing', async () => {
    expect(await send({ id: 5, method: 'nope' })).toMatchObject({ error: { code: -32601 } });
    expect(await send({ id: 6, method: 'tools/call', params: { name: 'nope' } })).toMatchObject({ error: { code: -32602 } });
    expect(await send({ method: 'notifications/initialized' })).toBeUndefined();
    expect(await handle('not json')).toMatchObject({ error: { code: -32700 } });
  });
});
