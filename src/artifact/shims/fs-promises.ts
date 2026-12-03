import type { DesktopDirEntry, DesktopStats } from '../desktop.js';
import { call, hostFs } from './host.js';

/**
 * `node:fs/promises` for the artifact build, backed by the desktop app's file
 * API. Only what src/core and src/server call is here, with Node's shapes:
 * stats and directory entries have methods, errors carry `code`.
 */
type Encoding = BufferEncoding | { encoding?: BufferEncoding | null } | null | undefined;

const encodingOf = (option: Encoding) => (typeof option === 'object' && option !== null ? option.encoding : option);

class Stats {
  readonly size: number;
  readonly mode: number;
  readonly mtimeMs: number;
  readonly ctimeMs: number;
  readonly birthtimeMs: number;
  readonly mtime: Date;
  readonly #raw: DesktopStats;
  constructor(raw: DesktopStats) {
    this.#raw = raw;
    this.size = raw.size;
    this.mode = raw.mode;
    this.mtimeMs = raw.mtimeMs;
    this.ctimeMs = raw.ctimeMs;
    this.birthtimeMs = raw.birthtimeMs;
    this.mtime = new Date(raw.mtimeMs);
  }
  isFile() {
    return this.#raw.isFile;
  }
  isDirectory() {
    return this.#raw.isDirectory;
  }
  isSymbolicLink() {
    return this.#raw.isSymbolicLink;
  }
}

class Dirent {
  readonly name: string;
  readonly #raw: DesktopDirEntry;
  constructor(raw: DesktopDirEntry) {
    this.#raw = raw;
    this.name = raw.name;
  }
  isFile() {
    return this.#raw.isFile;
  }
  isDirectory() {
    return this.#raw.isDirectory;
  }
  isSymbolicLink() {
    return this.#raw.isSymbolicLink;
  }
}

export async function readFile(path: string, options?: Encoding): Promise<string | Uint8Array> {
  const encoding = encodingOf(options);
  if (encoding === 'utf8' || encoding === 'utf-8') return call(() => hostFs().readFile(path, 'utf8'));
  if (encoding) throw new Error(`readFile: encoding ${encoding} is not supported in the artifact build`);
  return call(() => hostFs().readFile(path));
}

/** Strings are written as UTF-8, whatever encoding is passed: the shared code only writes UTF-8. */
export async function writeFile(path: string, data: string | Uint8Array, _options?: Encoding): Promise<void> {
  return call(() => (typeof data === 'string' ? hostFs().writeFile(path, data, 'utf8') : hostFs().writeFile(path, data)));
}

export async function readdir(path: string, options?: { withFileTypes?: boolean }): Promise<string[] | Dirent[]> {
  const entries = await call(() => hostFs().readdir(path));
  return options?.withFileTypes ? entries.map((entry) => new Dirent(entry)) : entries.map((entry) => entry.name);
}

export async function stat(path: string): Promise<Stats> {
  return new Stats(await call(() => hostFs().stat(path)));
}

export async function lstat(path: string): Promise<Stats> {
  return new Stats(await call(() => hostFs().lstat(path)));
}

export async function realpath(path: string): Promise<string> {
  return call(() => hostFs().realpath(path));
}

export async function mkdir(path: string, options?: { recursive?: boolean }): Promise<void> {
  return call(() => hostFs().mkdir(path, options));
}

export async function rename(from: string, to: string): Promise<void> {
  return call(() => hostFs().rename(from, to));
}

export async function unlink(path: string): Promise<void> {
  return call(() => hostFs().rm(path));
}

export default { readFile, writeFile, readdir, stat, lstat, realpath, mkdir, rename, unlink };
