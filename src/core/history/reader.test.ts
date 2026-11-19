import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { discoverProjects, projectsFromHistory, readHistory } from './reader.js';

const HISTORY = resolve(import.meta.dirname, '../../../test/fixtures/history/history.jsonl');

describe('readHistory', () => {
  it('parses each well-formed line and counts the malformed ones', async () => {
    const history = await readHistory(HISTORY);

    expect(history.entries).toEqual([
      { prompt: '/grill-me plan it', timestamp: 1000, project: '/projects/alpha' },
      { prompt: 'hello', timestamp: 3000, project: '/projects/beta' },
      { prompt: '/deploy prod', timestamp: 2000, project: '/projects/alpha' },
      { prompt: 'no project', timestamp: 5000 },
      // A relative project path can't be resolved reliably, so it's dropped.
      { prompt: 'relative project', timestamp: 6000 },
      { prompt: 'no timestamp', project: '/projects/untimed' },
    ]);
    // Not JSON, a JSON array, no `display`, and a truncated last line.
    expect(history.malformedLines).toBe(4);
  });

  it('treats a missing file as an empty history', async () => {
    expect(await readHistory(join(tmpdir(), 'harness-toolkit-no-such-history.jsonl'))).toEqual({
      entries: [],
      malformedLines: 0,
    });
  });
});

describe('projectsFromHistory', () => {
  it('de-duplicates projects, most recently used first', async () => {
    const projects = projectsFromHistory(await readHistory(HISTORY));

    expect(projects).toEqual([
      { path: '/projects/beta', name: 'beta', lastUsedAt: 3000 },
      // `/projects/alpha/` and `/projects/alpha` are the same project.
      { path: '/projects/alpha', name: 'alpha', lastUsedAt: 2000 },
      { path: '/projects/untimed', name: 'untimed' },
    ]);
  });

  it('returns nothing for an empty history', () => {
    expect(projectsFromHistory({ entries: [], malformedLines: 0 })).toEqual([]);
  });
});

describe('discoverProjects', () => {
  let tmp: string;
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  it('returns projects that still exist and silently skips the rest', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-history-'));
    const kept = join(tmp, 'kept');
    await mkdir(kept);
    await writeFile(join(tmp, 'a-file'), '');
    const lines = [
      { display: 'a', timestamp: 1, project: kept },
      { display: 'b', timestamp: 2, project: join(tmp, 'deleted') },
      { display: 'c', timestamp: 3, project: join(tmp, 'a-file') },
      { display: 'd', timestamp: 4, project: kept },
    ];
    const historyFile = join(tmp, 'history.jsonl');
    await writeFile(historyFile, lines.map((line) => JSON.stringify(line)).join('\n') + '\nbroken\n');

    expect(await discoverProjects(historyFile)).toEqual([{ path: kept, name: 'kept', lastUsedAt: 4 }]);
  });

  it('returns no projects when the history file is missing', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-history-'));
    expect(await discoverProjects(join(tmp, 'history.jsonl'))).toEqual([]);
  });
});
