import type { Stats } from 'node:fs';
import * as fs from 'node:fs/promises';
import type { DesktopFs } from './desktop.js';

/** A desktop file API over the real disk, with the desktop app's error style (`"ENOENT: ..."`, no `code`). */
export function nodeBackedDesktopFs(): DesktopFs {
  const wrap =
    <A extends unknown[], R>(run: (...args: A) => Promise<R>) =>
    async (...args: A): Promise<R> => {
      try {
        return await run(...args);
      } catch (err) {
        throw new Error(`${(err as NodeJS.ErrnoException).code}: ${(err as Error).message}`);
      }
    };
  const stats = (s: Stats) => ({
    size: s.size,
    mode: s.mode,
    mtimeMs: s.mtimeMs,
    ctimeMs: s.ctimeMs,
    birthtimeMs: s.birthtimeMs,
    isFile: s.isFile(),
    isDirectory: s.isDirectory(),
    isSymbolicLink: s.isSymbolicLink(),
  });
  return {
    readFile: wrap(async (path: string, encoding?: 'utf8' | 'base64') =>
      encoding ? fs.readFile(path, encoding) : new Uint8Array(await fs.readFile(path)),
    ) as DesktopFs['readFile'],
    writeFile: wrap((path: string, data: string | Uint8Array) => fs.writeFile(path, data)),
    readdir: wrap(async (path: string) =>
      (await fs.readdir(path, { withFileTypes: true })).map((d) => ({
        name: d.name,
        isFile: d.isFile(),
        isDirectory: d.isDirectory(),
        isSymbolicLink: d.isSymbolicLink(),
      })),
    ),
    stat: wrap(async (path: string) => stats(await fs.stat(path))),
    lstat: wrap(async (path: string) => stats(await fs.lstat(path))),
    exists: (path: string) => fs.access(path).then(
      () => true,
      () => false,
    ),
    mkdir: wrap(async (path: string, options?: { recursive?: boolean }) => void (await fs.mkdir(path, options))),
    rm: wrap((path: string, options?: { recursive?: boolean; force?: boolean }) => fs.rm(path, options)),
    rename: wrap((from: string, to: string) => fs.rename(from, to)),
    realpath: wrap((path: string) => fs.realpath(path)),
  };
}
