/**
 * The bits of Node's `process` global the shared code touches (`env` for the
 * state path's defaults, `pid` in temp file names). Imported first by the
 * artifact entry.
 */
const g = globalThis as { process?: unknown };
g.process ??= { env: {}, pid: 1, platform: 'darwin', cwd: () => '/' };
export {};
