/**
 * The slices of the Claude artifact `desktop` and `mcp` APIs (contract
 * 0.2.100) the app uses. The full definitions live with the artifact runtime;
 * only what is called here is typed, so a change upstream shows up as a type
 * error here.
 */
export interface Desktop {
  install: {
    state(): Promise<'available' | 'installed' | 'unavailable'>;
    request(): Promise<'installed' | 'cancelled' | 'unavailable' | 'failed'>;
    open?(): Promise<'opened' | 'cancelled' | 'unavailable' | 'failed'>;
  };
  /** Only in the installed app's own window. */
  app?: { dock: { setIcon(pngDataUrl: string): Promise<{ written: boolean }> } };
}

/** How a rejected `callTool` looks: branch on `code`. */
export interface McpError {
  code: string;
  message: string;
}

export interface Mcp {
  callTool(
    server: string,
    tool: string,
    input?: unknown,
    options?: { cache?: false },
  ): Promise<{ payload?: unknown }>;
}

declare global {
  interface Window {
    claude?: {
      use(name: 'desktop'): Promise<Desktop | null>;
      use(name: 'mcp'): Promise<Mcp | null>;
    };
  }
}
