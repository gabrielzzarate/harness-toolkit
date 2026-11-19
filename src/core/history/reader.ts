import { readFile, stat } from 'node:fs/promises';
import { basename, isAbsolute, resolve } from 'node:path';
import type { History, HistoryEntry, KnownProject } from './types.js';

export type { History, HistoryEntry, KnownProject } from './types.js';
export { usageFromHistory } from './usage.js';

/**
 * History Reader: derives facts from Claude Code's prompt history
 * (`~/.claude/history.jsonl`, one JSON object per prompt).
 *
 * Reading and deriving are separate: `readHistory` does the only file access
 * and returns the parsed entries; pure functions like `projectsFromHistory`
 * derive answers from them: `projectsFromHistory` here, and
 * `usageFromHistory` (usage stats, #10) in `usage.ts`.
 *
 * Privacy: history stays in memory. Nothing here writes anywhere.
 */


/**
 * Reads and parses the history file. Never throws for bad content: malformed
 * lines are counted and skipped, and a missing file is an empty history.
 */
export async function readHistory(historyFile: string): Promise<History> {
  let text: string;
  try {
    text = await readFile(historyFile, 'utf8');
  } catch {
    return { entries: [], malformedLines: 0 };
  }

  const entries: HistoryEntry[] = [];
  let malformedLines = 0;
  for (const line of text.split('\n')) {
    if (line.trim() === '') continue;
    const entry = parseLine(line);
    if (entry) entries.push(entry);
    else malformedLines++;
  }
  return { entries, malformedLines };
}

function parseLine(line: string): HistoryEntry | undefined {
  let data: unknown;
  try {
    data = JSON.parse(line);
  } catch {
    return undefined;
  }
  if (typeof data !== 'object' || data === null || Array.isArray(data)) return undefined;
  const record = data as Record<string, unknown>;
  if (typeof record.display !== 'string') return undefined;

  const entry: HistoryEntry = { prompt: record.display };
  if (typeof record.timestamp === 'number' && Number.isFinite(record.timestamp)) entry.timestamp = record.timestamp;
  if (typeof record.project === 'string' && isAbsolute(record.project)) entry.project = resolve(record.project);
  return entry;
}

/**
 * The distinct projects in a history, most recently used first. Paths are
 * normalized, so `/a/b` and `/a/b/` are one project.
 */
export function projectsFromHistory(history: History): KnownProject[] {
  const byPath = new Map<string, KnownProject>();
  for (const { project, timestamp } of history.entries) {
    if (!project) continue;
    const known = byPath.get(project) ?? { path: project, name: basename(project) || project };
    if (timestamp !== undefined && (known.lastUsedAt === undefined || timestamp > known.lastUsedAt)) {
      known.lastUsedAt = timestamp;
    }
    byPath.set(project, known);
  }
  return [...byPath.values()].sort(
    (a, b) => (b.lastUsedAt ?? -Infinity) - (a.lastUsedAt ?? -Infinity) || a.path.localeCompare(b.path),
  );
}

/**
 * Project discovery: the projects in the history file that still exist on
 * disk. Missing projects are dropped silently.
 */
export async function discoverProjects(historyFile: string): Promise<KnownProject[]> {
  const projects = projectsFromHistory(await readHistory(historyFile));
  const exists = await Promise.all(projects.map((project) => isDirectory(project.path)));
  return projects.filter((_, i) => exists[i]);
}

async function isDirectory(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isDirectory();
  } catch {
    return false;
  }
}
