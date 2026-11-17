import { createServer } from 'node:net';

/**
 * Returns `preferred` if it is free on `host`, otherwise the next free port
 * after it.
 */
export async function findFreePort(
  preferred: number,
  host: string,
  attempts = 50,
): Promise<number> {
  for (let port = preferred; port < preferred + attempts; port++) {
    if (await isFree(port, host)) return port;
  }
  throw new Error(`No free port found in ${preferred}-${preferred + attempts - 1}`);
}

function isFree(port: number, host: string): Promise<boolean> {
  return new Promise((resolve) => {
    const probe = createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, host);
  });
}
