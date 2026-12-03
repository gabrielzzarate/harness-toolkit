/**
 * The slice of the Claude artifact `desktop` API (contract 0.2.100) the app
 * uses. The full definitions live with the artifact runtime; only what is
 * called here is typed, so a change upstream shows up as a type error here.
 */
export interface DesktopStats {
  size: number;
  mode: number;
  mtimeMs: number;
  ctimeMs: number;
  birthtimeMs: number;
  isFile: boolean;
  isDirectory: boolean;
  isSymbolicLink: boolean;
}

export interface DesktopDirEntry {
  name: string;
  isFile: boolean;
  isDirectory: boolean;
  isSymbolicLink: boolean;
}

export interface DesktopFs {
  readFile(path: string, encoding: 'utf8' | 'base64'): Promise<string>;
  readFile(path: string): Promise<Uint8Array>;
  writeFile(path: string, data: string | Uint8Array, encoding?: 'utf8' | 'base64'): Promise<void>;
  readdir(path: string): Promise<DesktopDirEntry[]>;
  stat(path: string): Promise<DesktopStats>;
  lstat(path: string): Promise<DesktopStats>;
  exists(path: string): Promise<boolean>;
  mkdir(path: string, options?: { recursive?: boolean }): Promise<void>;
  rm(path: string, options?: { recursive?: boolean; force?: boolean }): Promise<void>;
  rename(from: string, to: string): Promise<void>;
  realpath(path: string): Promise<string>;
}

export type DesktopPermissionState = 'granted' | 'prompt' | 'denied' | 'unavailable';

export interface Desktop {
  install: {
    state(): Promise<'available' | 'installed' | 'unavailable'>;
    request(): Promise<'installed' | 'cancelled' | 'unavailable' | 'failed'>;
    open?(): Promise<'opened' | 'cancelled' | 'unavailable' | 'failed'>;
  };
  permissions: {
    state(name: 'full-access'): Promise<DesktopPermissionState>;
    request(names?: 'full-access'[]): Promise<Record<string, DesktopPermissionState>>;
    manage(): Promise<void>;
  };
  app: { dock: { setIcon(pngDataUrl: string): Promise<{ written: boolean }> } };
  fs?: DesktopFs;
  os: { homedir(): Promise<string> };
}

declare global {
  interface Window {
    claude?: { use(name: 'desktop'): Promise<Desktop | null> };
  }
}
