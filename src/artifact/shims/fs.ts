/**
 * `node:fs` for the artifact build. Only the server's native file watcher
 * uses it, and the artifact swaps that watcher for a polling one, so nothing
 * here should run.
 */
const unsupported = (name: string) => () => {
  throw new Error(`${name} is not available in the artifact build`);
};
export const statSync = unsupported('fs.statSync');
export const existsSync = unsupported('fs.existsSync');
export const watch = unsupported('fs.watch');
export type FSWatcher = never;
export default { statSync, existsSync, watch };
