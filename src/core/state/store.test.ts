import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { addFavorite, createWorkflow, emptyState } from './operations.js';
import { createStateStore, defaultStatePath, loadState, saveState, StateVersionError } from './store.js';
import type { ItemSnapshot } from './types.js';

const NOW = new Date('2026-11-17T12:00:00.000Z');

function snapshot(name: string): ItemSnapshot {
  return { type: 'skill', scope: 'user', displayName: name, invocationName: name, description: '' };
}

let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-state-'));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

describe('defaultStatePath', () => {
  it('uses ~/.config by default', () => {
    expect(defaultStatePath({}, '/home/me')).toBe('/home/me/.config/harness-toolkit/state.json');
  });

  it('respects XDG_CONFIG_HOME', () => {
    expect(defaultStatePath({ XDG_CONFIG_HOME: '/xdg' }, '/home/me')).toBe('/xdg/harness-toolkit/state.json');
  });

  it('lets HARNESS_TOOLKIT_STATE override everything', () => {
    expect(
      defaultStatePath({ HARNESS_TOOLKIT_STATE: '/tmp/s.json', XDG_CONFIG_HOME: '/xdg' }, '/home/me'),
    ).toBe('/tmp/s.json');
  });
});

describe('loadState and saveState', () => {
  it('returns the empty state when the file does not exist, without creating it', async () => {
    const path = join(tmp, 'nested/state.json');

    expect(await loadState(path)).toEqual(emptyState());
    expect(await readdir(tmp)).toEqual([]);
  });

  it('round-trips a saved state, creating the directory on first write', async () => {
    const path = join(tmp, 'harness-toolkit/state.json');
    const state = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);

    await saveState(path, state);

    expect(await loadState(path)).toEqual(state);
    expect(JSON.parse(await readFile(path, 'utf8'))).toMatchObject({ version: 1 });
  });

  it('leaves no temp file behind after saving', async () => {
    const path = join(tmp, 'state.json');

    await saveState(path, emptyState());
    await saveState(path, addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW));

    expect(await readdir(tmp)).toEqual(['state.json']);
  });

  it('moves a file with invalid JSON aside and starts fresh', async () => {
    const path = join(tmp, 'state.json');
    await writeFile(path, '{ not json');
    const warnings: string[] = [];

    const state = await loadState(path, { onWarning: (message) => warnings.push(message) });

    expect(state).toEqual(emptyState());
    const files = await readdir(tmp);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/^state\.json\.corrupt-/);
    expect(await readFile(join(tmp, files[0]!), 'utf8')).toBe('{ not json');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('invalid JSON');
  });

  it('treats valid JSON with the wrong structure as corrupt', async () => {
    const path = join(tmp, 'state.json');
    await writeFile(path, JSON.stringify({ version: 1, sections: 'nope', favorites: {} }));

    expect(await loadState(path)).toEqual(emptyState());
    expect((await readdir(tmp))[0]).toMatch(/^state\.json\.corrupt-/);
  });

  it('round-trips the team marketplace setting and reads files without it as never asked', async () => {
    const path = join(tmp, 'state.json');
    await writeFile(path, JSON.stringify({ version: 1, sections: [], favorites: {} }));
    expect((await loadState(path)).teamMarketplace).toBeUndefined();

    for (const teamMarketplace of [null, { name: 'acme', source: 'acme/plugins' }]) {
      await saveState(path, { ...emptyState(), teamMarketplace });
      expect((await loadState(path)).teamMarketplace).toEqual(teamMarketplace);
    }
  });

  it('drops a malformed team marketplace setting but keeps the rest of the file', async () => {
    const path = join(tmp, 'state.json');
    const favorites = { 'skill:user/a': { addedAt: NOW.toISOString(), snapshot: snapshot('a') } };
    const sections = [{ id: 'default', name: 'Favorites', itemIds: ['skill:user/a'] }];
    await writeFile(path, JSON.stringify({ version: 1, sections, favorites, teamMarketplace: { name: 42 } }));

    const state = await loadState(path);
    expect(state).toEqual({ version: 1, sections, favorites });
    expect(await readdir(tmp)).toEqual(['state.json']);
  });

  it('round-trips personal workflows and reads files without them as having none', async () => {
    const path = join(tmp, 'state.json');
    await writeFile(path, JSON.stringify({ version: 1, sections: [], favorites: {} }));
    expect((await loadState(path)).workflows).toBeUndefined();

    const state = createWorkflow(
      emptyState(),
      { title: 'Plan', steps: [{ use: '/grill-me', notes: 'First.' }, { use: '@agent-reviewer' }], body: 'When.' },
      { now: NOW },
    );
    await saveState(path, state);
    expect(await loadState(path)).toEqual(state);
    expect(JSON.parse(await readFile(path, 'utf8')).workflows.plan).toEqual({
      title: 'Plan',
      description: '',
      steps: [{ use: '/grill-me', notes: 'First.' }, { use: '@agent-reviewer' }],
      body: 'When.',
      createdAt: NOW.toISOString(),
      updatedAt: NOW.toISOString(),
    });
  });

  it('keeps usable hand-edited workflows and drops malformed ones, with a warning', async () => {
    const path = join(tmp, 'state.json');
    const favorites = { 'skill:user/a': { addedAt: NOW.toISOString(), snapshot: snapshot('a') } };
    const sections = [{ id: 'default', name: 'Favorites', itemIds: ['skill:user/a'] }];
    const workflows = {
      // Missing description, body, and timestamps; one malformed step.
      'hand-made': { title: ' Hand made ', steps: [{ use: '/a' }, { notes: 'no use' }, { use: '/b', notes: ' n ' }] },
      'no-title': { title: '', steps: [{ use: '/a' }] },
      'no-steps': { title: 'Nothing', steps: [{ use: ' ' }] },
      'Bad Name': { title: 'Bad', steps: [{ use: '/a' }] },
      'not-an-object': 'nope',
    };
    await writeFile(path, JSON.stringify({ version: 1, sections, favorites, workflows }));
    const warnings: string[] = [];

    const state = await loadState(path, { onWarning: (message) => warnings.push(message) });

    expect(state).toEqual({
      version: 1,
      sections,
      favorites,
      workflows: {
        'hand-made': {
          title: 'Hand made',
          description: '',
          steps: [{ use: '/a' }, { use: '/b', notes: 'n' }],
          body: '',
          createdAt: '',
          updatedAt: '',
        },
      },
    });
    expect(warnings).toEqual(
      ['no-title', 'no-steps', 'Bad Name', 'not-an-object'].map(
        (name) => `${path}: personal workflow "${name}" is malformed; ignored.`,
      ),
    );
    // Not treated as a corrupt file.
    expect(await readdir(tmp)).toEqual(['state.json']);
  });

  it('ignores a "workflows" field that is not an object', async () => {
    const path = join(tmp, 'state.json');
    await writeFile(path, JSON.stringify({ version: 1, sections: [], favorites: {}, workflows: [1, 2] }));
    const warnings: string[] = [];
    expect(await loadState(path, { onWarning: (message) => warnings.push(message) })).toEqual(emptyState());
    expect(warnings).toEqual([`${path}: "workflows" is not an object; ignored.`]);
  });

  it('refuses a file from a newer version and leaves it untouched', async () => {
    const path = join(tmp, 'state.json');
    const future = JSON.stringify({ version: 99, everything: 'different' });
    await writeFile(path, future);

    await expect(loadState(path)).rejects.toBeInstanceOf(StateVersionError);
    expect(await readFile(path, 'utf8')).toBe(future);
  });
});

describe('createStateStore', () => {
  it('applies an update and persists it', async () => {
    const store = createStateStore(join(tmp, 'state.json'));

    const result = await store.update((state) => addFavorite(state, 'skill:user/a', snapshot('a'), NOW));

    expect(result.favorites).toHaveProperty(['skill:user/a']);
    expect(await store.read()).toEqual(result);
  });

  it('does not write when the update changes nothing', async () => {
    const store = createStateStore(join(tmp, 'state.json'));

    await store.update((state) => state);

    expect(await readdir(tmp)).toEqual([]);
  });

  it('serializes concurrent updates so none are lost', async () => {
    const store = createStateStore(join(tmp, 'state.json'));
    const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];

    await Promise.all(
      names.map((name) => store.update((state) => addFavorite(state, `skill:user/${name}`, snapshot(name), NOW))),
    );

    const state = await store.read();
    expect(state.sections[0]?.itemIds).toEqual(names.map((name) => `skill:user/${name}`));
  });

  it('keeps working after an update throws', async () => {
    const store = createStateStore(join(tmp, 'state.json'));

    await expect(
      store.update(() => {
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    const state = await store.update((s) => addFavorite(s, 'skill:user/a', snapshot('a'), NOW));

    expect(Object.keys(state.favorites)).toEqual(['skill:user/a']);
  });
});
