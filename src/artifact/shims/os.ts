import { hostHome } from './host.js';

/** `node:os` for the artifact build: only `homedir`, set from the desktop API at startup. */
export function homedir(): string {
  return hostHome();
}

export default { homedir };
