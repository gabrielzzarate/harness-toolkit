/**
 * The slice of MCP the Claude desktop app uses to call a local server over
 * stdio: one JSON-RPC 2.0 message per line, with `initialize`, `ping`,
 * `tools/list` and `tools/call`.
 */
export interface Tool {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean };
  run(args: Record<string, unknown>): Promise<Record<string, unknown>>;
}

interface Request {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

type Response =
  | { jsonrpc: '2.0'; id: string | number | null; result: unknown }
  | { jsonrpc: '2.0'; id: string | number | null; error: { code: number; message: string } };

const PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'];

class RpcError extends Error {
  constructor(
    readonly code: number,
    message: string,
  ) {
    super(message);
  }
}

/** Returns a function that answers one incoming line, or `undefined` for a notification. */
export function createMcpHandler(tools: Tool[], serverInfo: { name: string; version: string }) {
  const methods: Record<string, (params: Record<string, unknown>) => Promise<unknown> | unknown> = {
    initialize: ({ protocolVersion }) => ({
      protocolVersion: PROTOCOL_VERSIONS.includes(protocolVersion as string) ? protocolVersion : PROTOCOL_VERSIONS[0],
      capabilities: { tools: {} },
      serverInfo,
    }),
    ping: () => ({}),
    'tools/list': () => ({
      tools: tools.map(({ name, description, inputSchema, annotations }) => ({ name, description, inputSchema, annotations })),
    }),
    'tools/call': async ({ name, arguments: args }) => {
      const tool = tools.find((t) => t.name === name);
      if (!tool) throw new RpcError(-32602, `Unknown tool: ${String(name)}`);
      try {
        const result = await tool.run((args as Record<string, unknown> | undefined) ?? {});
        return { content: [{ type: 'text', text: JSON.stringify(result) }], structuredContent: result };
      } catch (err) {
        return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true };
      }
    },
  };

  return async (line: string): Promise<Response | undefined> => {
    let message: Request;
    try {
      message = JSON.parse(line) as Request;
    } catch {
      return { jsonrpc: '2.0', id: null, error: { code: -32700, message: 'Parse error' } };
    }
    if (message.id === undefined) return undefined;
    const method = message.method && Object.hasOwn(methods, message.method) ? methods[message.method] : undefined;
    if (!method) return { jsonrpc: '2.0', id: message.id, error: { code: -32601, message: `Method not found: ${message.method}` } };
    try {
      return { jsonrpc: '2.0', id: message.id, result: await method(message.params ?? {}) };
    } catch (err) {
      const code = err instanceof RpcError ? err.code : -32603;
      return { jsonrpc: '2.0', id: message.id, error: { code, message: err instanceof Error ? err.message : String(err) } };
    }
  };
}
