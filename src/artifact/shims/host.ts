import type { DesktopFs } from '../desktop.js';

/**
 * The host the Node shims read from: the desktop app's file API and the
 * person's home folder. Set once by the artifact's entry before the API runs.
 */
let fs: DesktopFs | undefined;
let home = '/';

export function setHost(next: { fs: DesktopFs; home: string }): void {
  fs = next.fs;
  home = next.home;
  const proc = (globalThis as { process?: { cwd?: () => string } }).process;
  if (proc) proc.cwd = () => home;
}

export function hostFs(): DesktopFs {
  if (!fs) throw withCode(new Error('ENOSYS: the desktop file API is not ready'));
  return fs;
}

export function hostHome(): string {
  return home;
}

/**
 * The desktop API rejects with messages like `"ENOENT: no such file"`. Node
 * callers look at `err.code`, so copy the code over.
 */
export function withCode<T>(err: T): T {
  if (err instanceof Error && !(err as NodeJS.ErrnoException).code) {
    const code = /^([A-Z][A-Z0-9_]+)\b/.exec(err.message)?.[1];
    if (code) (err as NodeJS.ErrnoException).code = code;
  }
  return err;
}

/** Runs a host call, giving its rejection a Node-style `code`. */
export async function call<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run();
  } catch (err) {
    throw withCode(err);
  }
}
