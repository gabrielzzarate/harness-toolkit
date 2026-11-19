import { randomBytes } from 'node:crypto';
import { mkdir, readFile, rename, unlink, writeFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { emptyState } from './operations.js';
import { STATE_VERSION, type State } from './types.js';

/**
 * Where the state file lives:
 * `$HARNESS_TOOLKIT_STATE`, else `$XDG_CONFIG_HOME/harness-toolkit/state.json`,
 * else `~/.config/harness-toolkit/state.json`.
 */
export function defaultStatePath(
  env: Record<string, string | undefined> = process.env,
  home: string = homedir(),
): string {
  if (env.HARNESS_TOOLKIT_STATE) return env.HARNESS_TOOLKIT_STATE;
  const configHome = env.XDG_CONFIG_HOME || join(home, '.config');
  return join(configHome, 'harness-toolkit', 'state.json');
}

/** Thrown when the state file was written by a newer harness-toolkit. */
export class StateVersionError extends Error {
  constructor(
    readonly path: string,
    readonly fileVersion: number,
  ) {
    super(
      `${path} has schema version ${fileVersion}, but this harness-toolkit only understands up to ${STATE_VERSION}. Update harness-toolkit.`,
    );
    this.name = 'StateVersionError';
  }
}

export interface LoadOptions {
  /** Called with a human-readable message when the file had to be reset. */
  onWarning?: (message: string) => void;
}

/**
 * Reads the state file, migrating older schema versions forward.
 *
 * - Missing file: returns the empty state (nothing is written).
 * - Unreadable JSON or an invalid shape: the bad file is renamed to
 *   `state.json.corrupt-<timestamp>` so nothing is lost, and the empty state
 *   is returned.
 * - A version newer than this build: throws `StateVersionError` and leaves
 *   the file alone, so an old build never clobbers newer data.
 */
export async function loadState(path: string, options: LoadOptions = {}): Promise<State> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    if (isNotFound(err)) return emptyState();
    throw err;
  }

  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch (err) {
    return recoverFromCorrupt(path, `invalid JSON (${(err as Error).message})`, options);
  }

  const version = isRecord(raw) ? raw.version : undefined;
  if (typeof version === 'number' && version > STATE_VERSION) {
    throw new StateVersionError(path, version);
  }

  const state = migrate(raw);
  if (!state) return recoverFromCorrupt(path, 'unrecognized structure', options);
  return state;
}

/**
 * Writes the state atomically: a temp file in the same directory, then a
 * rename over the target. Creates the directory on first write.
 */
export async function saveState(path: string, state: State): Promise<void> {
  const dir = dirname(path);
  await mkdir(dir, { recursive: true });
  const temp = join(dir, `.${basename(path)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`);
  try {
    await writeFile(temp, `${JSON.stringify(state, null, 2)}\n`, 'utf8');
    await rename(temp, path);
  } catch (err) {
    await unlink(temp).catch(() => {});
    throw err;
  }
}

/** A state file handle whose updates run one at a time. */
export interface StateStore {
  readonly path: string;
  /** Loads the current state. */
  read(): Promise<State>;
  /**
   * Loads, applies `change`, and saves if the state changed. Updates are
   * queued, so concurrent callers never overwrite each other's changes.
   * Resolves with the resulting state.
   */
  update(change: (state: State) => State): Promise<State>;
}

/** Opens the state file at `path`. Nothing is read until it's used. */
export function createStateStore(path: string, options: LoadOptions = {}): StateStore {
  let queue: Promise<unknown> = Promise.resolve();

  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const run = queue.then(task, task);
    queue = run.catch(() => {});
    return run;
  }

  return {
    path,
    // Reads go through the queue too, so they never see a half-applied update.
    read: () => enqueue(() => loadState(path, options)),
    update: (change) =>
      enqueue(async () => {
        const prev = await loadState(path, options);
        const next = change(prev);
        if (next !== prev) await saveState(path, next);
        return next;
      }),
  };
}

/**
 * Forward migrations, keyed by the version they upgrade *from*. Each returns
 * the raw object at the next version. Add one here whenever STATE_VERSION
 * goes up; never edit an existing step.
 */
const MIGRATIONS: Record<number, (raw: Record<string, unknown>) => Record<string, unknown>> = {};

/** Brings raw parsed JSON up to the current version, or undefined if it isn't a state file. */
function migrate(raw: unknown): State | undefined {
  if (!isRecord(raw) || typeof raw.version !== 'number') return undefined;
  let current = raw;
  while ((current.version as number) < STATE_VERSION) {
    const step = MIGRATIONS[current.version as number];
    if (!step) return undefined;
    current = step(current);
  }
  return isState(current) ? withValidTeamMarketplace(current) : undefined;
}

/**
 * A hand-edited `teamMarketplace` that isn't `null` or `{ name, source? }` is
 * dropped (so the first-run picker asks again) rather than discarding the
 * whole file as corrupt.
 */
function withValidTeamMarketplace(state: State): State {
  const team: unknown = state.teamMarketplace;
  if (team === undefined || team === null) return state;
  if (
    isRecord(team) &&
    typeof team.name === 'string' &&
    team.name.trim() !== '' &&
    (team.source === undefined || typeof team.source === 'string')
  ) {
    return state;
  }
  const { teamMarketplace: _dropped, ...rest } = state;
  return rest;
}

function isState(raw: Record<string, unknown>): raw is Record<string, unknown> & State {
  return (
    raw.version === STATE_VERSION &&
    Array.isArray(raw.sections) &&
    raw.sections.every(
      (section: unknown) =>
        isRecord(section) &&
        typeof section.id === 'string' &&
        typeof section.name === 'string' &&
        Array.isArray(section.itemIds) &&
        section.itemIds.every((id: unknown) => typeof id === 'string'),
    ) &&
    isRecord(raw.favorites) &&
    Object.values(raw.favorites).every(
      (favorite) =>
        isRecord(favorite) &&
        typeof favorite.addedAt === 'string' &&
        isRecord(favorite.snapshot) &&
        typeof favorite.snapshot.displayName === 'string' &&
        typeof favorite.snapshot.invocationName === 'string',
    )
  );
}

async function recoverFromCorrupt(path: string, reason: string, options: LoadOptions): Promise<State> {
  const backup = `${path}.corrupt-${new Date().toISOString().replace(/[:.]/g, '-')}`;
  await rename(path, backup);
  options.onWarning?.(`State file ${path} was unreadable (${reason}). Moved it to ${backup} and started fresh.`);
  return emptyState();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNotFound(err: unknown): boolean {
  return isRecord(err) && err.code === 'ENOENT';
}
