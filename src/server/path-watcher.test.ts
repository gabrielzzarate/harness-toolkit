import { mkdir, mkdtemp, realpath, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createPathWatcher, defaultIgnore, type PathWatcher } from './path-watcher.js';

// One real-filesystem test. OS watchers deliver events asynchronously (and
// FSEvents batches them), so waits are generous and the assertions only ask
// whether a change was reported, never how many times.

const WAIT_MS = 5_000;

let dir: string;
let watcher: PathWatcher | undefined;

afterEach(async () => {
  watcher?.close();
  watcher = undefined;
  if (dir) await rm(dir, { recursive: true, force: true });
});

/** Resolves once `changes` holds a path accepted by `match`. */
function waitFor(changes: string[], match: (path: string) => boolean): Promise<void> {
  return new Promise((resolve, reject) => {
    const started = Date.now();
    const tick = setInterval(() => {
      if (changes.some(match)) {
        clearInterval(tick);
        resolve();
      } else if (Date.now() - started > WAIT_MS) {
        clearInterval(tick);
        reject(new Error(`No matching change; saw ${JSON.stringify(changes)}`));
      }
    }, 25);
  });
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 300));

describe('createPathWatcher', () => {
  it('reports changes under watched folders, picks up a folder created later, and ignores the rest', async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'ht-watch-')));
    const skills = join(dir, 'skills');
    const agents = join(dir, 'agents'); // Doesn't exist yet.
    await mkdir(join(skills, 'demo'), { recursive: true });
    await mkdir(join(dir, 'projects'));

    const changes: string[] = [];
    watcher = createPathWatcher({ onChange: (path) => changes.push(path), anchorRoots: [dir] });
    const targets = [{ path: skills, recursive: true }, { path: agents }, { path: join(dir, 'settings.json') }];
    watcher.update(targets);
    await settle();

    // Noise: a sibling the targets don't cover.
    await writeFile(join(dir, 'history.jsonl'), '{}\n');
    await writeFile(join(dir, 'projects', 'transcript.jsonl'), '{}\n');

    await writeFile(join(skills, 'demo', 'SKILL.md'), '---\nname: demo\n---\n');
    await waitFor(changes, (path) => path.startsWith(skills));

    // A missing target is anchored on its parent, so creating it is noticed…
    await mkdir(agents);
    await waitFor(changes, (path) => path === agents);
    // …and once re-planned, changes inside it are reported.
    watcher.update(targets);
    await settle();
    await writeFile(join(agents, 'helper.md'), '# helper\n');
    await waitFor(changes, (path) => path === join(agents, 'helper.md'));

    await settle();
    expect(changes.filter((path) => path.includes('history.jsonl') || path.includes('projects'))).toEqual([]);
  }, 20_000);

  it('notices an anchor root that does not exist yet being created, without reporting its siblings', async () => {
    dir = await realpath(await mkdtemp(join(tmpdir(), 'ht-watch-')));
    const claudeDir = join(dir, '.claude'); // A fresh machine: no config dir yet.
    const skills = join(claudeDir, 'skills');

    const changes: string[] = [];
    watcher = createPathWatcher({ onChange: (path) => changes.push(path), anchorRoots: [claudeDir] });
    const targets = [{ path: skills, recursive: true }];
    watcher.update(targets);
    await settle();

    // Noise: a sibling of the root, in the folder that now holds the anchor.
    await writeFile(join(dir, '.zsh_history'), 'ls\n');

    await mkdir(skills, { recursive: true });
    await waitFor(changes, (path) => path === claudeDir);
    watcher.update(targets);
    await settle();
    await mkdir(join(skills, 'demo'));
    await writeFile(join(skills, 'demo', 'SKILL.md'), '---\nname: demo\n---\n');
    await waitFor(changes, (path) => path.startsWith(skills));

    await settle();
    expect(changes.filter((path) => path.includes('.zsh_history'))).toEqual([]);
  }, 20_000);
});

describe('defaultIgnore', () => {
  it('drops git internals, dependencies, and Finder metadata', () => {
    expect(defaultIgnore('team/.git/index')).toBe(true);
    expect(defaultIgnore('plugin/node_modules/x/index.js')).toBe(true);
    expect(defaultIgnore('skills/.DS_Store')).toBe(true);
    expect(defaultIgnore('plugin/.claude-plugin/plugin.json')).toBe(false);
    expect(defaultIgnore('demo/SKILL.md')).toBe(false);
  });
});
