import { StrictMode, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { MemoryRouter } from 'react-router';
import { App } from '../web/App.js';
import { FavoritesProvider } from '../web/favorites.js';
import { useInPageEvents } from '../web/live.js';
import type { Mcp, McpError } from './desktop.js';
import { FailedGate, SetupGate } from './Gate.js';
import { drawIcon } from './icon.js';
import { pollChanges, routeApiToMcp, SERVER, type CallTool } from './mcp-bridge.js';
import '../web/styles.css';
import './artifact.css';

/**
 * The artifact build's entry. The same React UI as the server build, talking
 * to the same API, which runs in a local MCP server (src/mcp) that the Claude
 * desktop app starts. `fetch('/api/...')` goes to that server through the app,
 * and live events come from polling it. Where the server can't be reached the
 * page explains why and how to set it up.
 */
const root = createRoot(document.getElementById('root')!);
const render = (node: ReactNode) => root.render(<StrictMode>{node}</StrictMode>);
let started = false;

async function boot() {
  const claude = window.claude;
  const [desktop, mcp] = await Promise.all([
    claude?.use('desktop').catch(() => null) ?? null,
    claude?.use('mcp').catch(() => null) ?? null,
  ]);
  desktop?.app?.dock.setIcon(drawIcon()).catch(console.error);
  if (!mcp) return render(<SetupGate desktop={desktop} check={{ hasRuntime: !!claude, hasMcp: false }} onRetry={retry} />);

  const callTool = toolCaller(mcp);
  try {
    await callTool('changes', {});
  } catch (err) {
    const { code, message } = (err ?? {}) as Partial<McpError>;
    return render(<SetupGate desktop={desktop} check={{ hasRuntime: true, hasMcp: true, code, message }} onRetry={retry} />);
  }
  if (started) return;
  started = true;
  routeApiToMcp(callTool);
  useInPageEvents((fire) => void pollChanges(callTool, fire));
  render(
    <FavoritesProvider>
      <App Router={MemoryRouter} />
    </FavoritesProvider>,
  );
}

function toolCaller(mcp: Mcp): CallTool {
  return async (tool, input) => (await mcp.callTool(SERVER, tool, input, { cache: false })).payload;
}

function retry() {
  render(<p className="artifact-loading">Checking…</p>);
  boot().catch(fail);
}

function fail(err: unknown) {
  render(<FailedGate message={err instanceof Error ? err.message : String(err)} />);
}

boot().catch(fail);
