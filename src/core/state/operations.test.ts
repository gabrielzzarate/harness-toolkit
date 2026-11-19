import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '../catalog/types.js';
import {
  addFavorite,
  createSection,
  deleteSection,
  emptyState,
  moveFavorite,
  moveSection,
  nextSectionId,
  refreshSnapshots,
  removeFavorite,
  renameSection,
  setTeamMarketplace,
  snapshotOf,
  StateOperationError,
} from './operations.js';
import type { ItemSnapshot, State } from './types.js';

const NOW = new Date('2026-11-17T12:00:00.000Z');

function snapshot(name: string): ItemSnapshot {
  return { type: 'skill', scope: 'user', displayName: name, invocationName: name, description: `About ${name}` };
}

function item(name: string, overrides: Partial<CatalogItem> = {}): CatalogItem {
  return {
    id: `skill:user/${name}`,
    type: 'skill',
    scope: 'user',
    displayName: name,
    invocationName: name,
    description: `About ${name}`,
    frontmatter: {},
    body: '',
    sourcePath: `/claude/skills/${name}/SKILL.md`,
    warnings: [],
    ...overrides,
  };
}

describe('emptyState', () => {
  it('is versioned with no sections or favorites', () => {
    expect(emptyState()).toEqual({ version: 1, sections: [], favorites: {} });
  });
});

describe('addFavorite', () => {
  it('creates the default section for the first favorite', () => {
    const state = addFavorite(emptyState(), 'skill:user/grill-me', snapshot('grill-me'), NOW);

    expect(state).toEqual({
      version: 1,
      sections: [{ id: 'default', name: 'Favorites', itemIds: ['skill:user/grill-me'] }],
      favorites: {
        'skill:user/grill-me': { addedAt: '2026-11-17T12:00:00.000Z', snapshot: snapshot('grill-me') },
      },
    });
  });

  it('appends later favorites to the existing default section', () => {
    let state = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    state = addFavorite(state, 'skill:user/b', snapshot('b'), NOW);

    expect(state.sections).toEqual([
      { id: 'default', name: 'Favorites', itemIds: ['skill:user/a', 'skill:user/b'] },
    ]);
    expect(Object.keys(state.favorites)).toEqual(['skill:user/a', 'skill:user/b']);
  });

  it('adds the default section after existing sections when it is missing', () => {
    const start: State = {
      version: 1,
      sections: [{ id: 'work', name: 'Work', itemIds: ['skill:user/a'] }],
      favorites: { 'skill:user/a': { addedAt: NOW.toISOString(), snapshot: snapshot('a') } },
    };

    const state = addFavorite(start, 'skill:user/b', snapshot('b'), NOW);

    expect(state.sections).toEqual([
      { id: 'work', name: 'Work', itemIds: ['skill:user/a'] },
      { id: 'default', name: 'Favorites', itemIds: ['skill:user/b'] },
    ]);
  });

  it('is a no-op for an item that is already a favorite', () => {
    const once = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    const twice = addFavorite(once, 'skill:user/a', snapshot('renamed'), new Date('2030-01-01'));

    expect(twice).toBe(once);
  });

  it('does not mutate its input', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    const copy = structuredClone(start);

    addFavorite(start, 'skill:user/b', snapshot('b'), NOW);

    expect(start).toEqual(copy);
  });
});

describe('removeFavorite', () => {
  it('removes the item from its section and the favorites map', () => {
    let state = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    state = addFavorite(state, 'skill:user/b', snapshot('b'), NOW);

    state = removeFavorite(state, 'skill:user/a');

    expect(state.sections).toEqual([{ id: 'default', name: 'Favorites', itemIds: ['skill:user/b'] }]);
    expect(Object.keys(state.favorites)).toEqual(['skill:user/b']);
  });

  it('keeps the section when its last favorite is removed', () => {
    const state = removeFavorite(addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW), 'skill:user/a');

    expect(state).toEqual({
      version: 1,
      sections: [{ id: 'default', name: 'Favorites', itemIds: [] }],
      favorites: {},
    });
  });

  it('is a no-op for an item that is not a favorite', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    expect(removeFavorite(start, 'skill:user/zzz')).toBe(start);
  });

  it('does not mutate its input', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    const copy = structuredClone(start);

    removeFavorite(start, 'skill:user/a');

    expect(start).toEqual(copy);
  });
});

describe('snapshotOf', () => {
  it('keeps the facts needed to show the item after it disappears', () => {
    expect(snapshotOf(item('grill-me', { argumentHint: '[topic]', body: 'long body' }))).toEqual({
      type: 'skill',
      scope: 'user',
      displayName: 'grill-me',
      invocationName: 'grill-me',
      description: 'About grill-me',
      sourcePath: '/claude/skills/grill-me/SKILL.md',
    });
  });

  it('records the plugin and marketplace of a plugin item', () => {
    const pluginItem = {
      ...item('grilling', {
        id: 'skill:plugin/mattpocock-skills:grilling',
        scope: 'plugin',
        invocationName: 'mattpocock-skills:grilling',
      }),
      plugin: { name: 'mattpocock-skills', marketplace: 'mattpocock', version: '1.0.0', enabled: true },
    };

    expect(snapshotOf(pluginItem)).toMatchObject({
      scope: 'plugin',
      plugin: { name: 'mattpocock-skills', marketplace: 'mattpocock' },
    });
    expect(snapshotOf(pluginItem).plugin).toEqual({ name: 'mattpocock-skills', marketplace: 'mattpocock' });
  });

  it('falls back to the plugin namespace in the ID when the item has no plugin details', () => {
    const pluginItem = item('grilling', {
      id: 'skill:plugin/mattpocock-skills:grilling',
      scope: 'plugin',
      invocationName: 'mattpocock-skills:grilling',
    });

    expect(snapshotOf(pluginItem).plugin).toEqual({ name: 'mattpocock-skills' });
  });
});

describe('refreshSnapshots', () => {
  it('updates snapshots of favorites that changed in the catalog', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);

    const state = refreshSnapshots(start, [item('a', { description: 'New words' })]);

    expect(state.favorites['skill:user/a']).toEqual({
      addedAt: NOW.toISOString(),
      snapshot: { ...snapshot('a'), description: 'New words', sourcePath: '/claude/skills/a/SKILL.md' },
    });
  });

  it('fills in origin details missing from snapshots saved before they existed', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);

    const state = refreshSnapshots(start, [item('a')]);

    expect(state.favorites['skill:user/a']?.snapshot.sourcePath).toBe('/claude/skills/a/SKILL.md');
  });

  it('keeps the last-known snapshot of favorites missing from the catalog', () => {
    const start = addFavorite(emptyState(), 'skill:user/gone', snapshot('gone'), NOW);
    expect(refreshSnapshots(start, [])).toBe(start);
  });

  it('carries a team favorite over to the plugin ID once the plugin is installed', () => {
    const teamId = 'skill:team/acme:deploy';
    const pluginId = 'skill:plugin/acme:deploy';
    let start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    start = addFavorite(start, teamId, snapshot('acme:deploy'), NOW);
    start = addFavorite(start, 'skill:user/b', snapshot('b'), NOW);

    const installed = item('acme:deploy', { id: pluginId, scope: 'plugin' });
    const state = refreshSnapshots(start, [item('a'), installed, item('b')]);

    expect(state.favorites[teamId]).toBeUndefined();
    expect(state.favorites[pluginId]?.addedAt).toBe(NOW.toISOString());
    expect(state.favorites[pluginId]?.snapshot.scope).toBe('plugin');
    expect(state.sections[0]?.itemIds).toEqual(['skill:user/a', pluginId, 'skill:user/b']);
  });

  it('carries a plugin favorite back to the team ID when the plugin is uninstalled', () => {
    const start = addFavorite(emptyState(), 'agent:plugin/acme:x', snapshot('acme:x'), NOW);

    const state = refreshSnapshots(start, [item('acme:x', { id: 'agent:team/acme:x', scope: 'team' })]);

    expect(Object.keys(state.favorites)).toEqual(['agent:team/acme:x']);
    expect(state.sections[0]?.itemIds).toEqual(['agent:team/acme:x']);
  });

  it('leaves a missing team favorite alone when its counterpart is already a favorite', () => {
    let start = addFavorite(emptyState(), 'skill:team/acme:x', snapshot('x'), NOW);
    start = addFavorite(start, 'skill:plugin/acme:x', snapshot('x'), NOW);

    const state = refreshSnapshots(start, [item('x', { id: 'skill:plugin/acme:x', scope: 'plugin' })]);

    expect(Object.keys(state.favorites).sort()).toEqual(['skill:plugin/acme:x', 'skill:team/acme:x']);
  });

  it('returns the same state when nothing changed', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshotOf(item('a')), NOW);
    expect(refreshSnapshots(start, [item('a'), item('other')])).toBe(start);
  });
});

// ---- Sections and moves (#6) ----

/** A state with the given sections; every listed name is a favorite `skill:user/<name>`. */
function withSections(...sections: [id: string, name: string, names: string[]][]): State {
  const state: State = { version: 1, sections: [], favorites: {} };
  for (const [id, name, names] of sections) {
    state.sections.push({ id, name, itemIds: names.map((n) => `skill:user/${n}`) });
    for (const n of names) {
      state.favorites[`skill:user/${n}`] = { addedAt: NOW.toISOString(), snapshot: snapshot(n) };
    }
  }
  return state;
}

/** Section IDs with their items' short names, for compact assertions. */
function layout(state: State): [string, string[]][] {
  return state.sections.map((s) => [s.id, s.itemIds.map((id) => id.replace('skill:user/', ''))]);
}

/** Every favorite is in exactly one section, and every section entry is a favorite. */
function expectInvariant(state: State): void {
  const placed = state.sections.flatMap((s) => s.itemIds);
  expect(new Set(placed).size).toBe(placed.length);
  expect([...placed].sort()).toEqual(Object.keys(state.favorites).sort());
}

function expectRejection(fn: () => unknown, code: StateOperationError['code']): void {
  let caught: unknown;
  try {
    fn();
  } catch (err) {
    caught = err;
  }
  expect(caught).toBeInstanceOf(StateOperationError);
  expect((caught as StateOperationError).code).toBe(code);
}

describe('addFavorite into a section', () => {
  it('appends a new favorite to the chosen section', () => {
    const start = withSections(['default', 'Favorites', ['a']], ['work', 'Work', ['b']]);

    const state = addFavorite(start, 'skill:user/c', snapshot('c'), NOW, 'work');

    expect(layout(state)).toEqual([
      ['default', ['a']],
      ['work', ['b', 'c']],
    ]);
    expectInvariant(state);
  });

  it('moves an existing favorite to the end of the chosen section, keeping its data', () => {
    const start = withSections(['default', 'Favorites', ['a']], ['work', 'Work', ['b']]);

    const state = addFavorite(start, 'skill:user/a', snapshot('renamed'), new Date('2030-01-01'), 'work');

    expect(layout(state)).toEqual([
      ['default', []],
      ['work', ['b', 'a']],
    ]);
    expect(state.favorites).toEqual(start.favorites);
  });

  it('is a no-op when the favorite is already in the chosen section', () => {
    const start = withSections(['work', 'Work', ['a', 'b']]);
    expect(addFavorite(start, 'skill:user/a', snapshot('a'), NOW, 'work')).toBe(start);
  });

  it('recreates the default section when it is chosen explicitly', () => {
    const start = withSections(['work', 'Work', ['a']]);

    expect(layout(addFavorite(start, 'skill:user/b', snapshot('b'), NOW, 'default'))).toEqual([
      ['work', ['a']],
      ['default', ['b']],
    ]);
    expect(layout(addFavorite(start, 'skill:user/a', snapshot('a'), NOW, 'default'))).toEqual([
      ['work', []],
      ['default', ['a']],
    ]);
  });

  it('rejects an unknown section', () => {
    const start = withSections(['default', 'Favorites', []]);
    expectRejection(() => addFavorite(start, 'skill:user/a', snapshot('a'), NOW, 'nope'), 'not-found');
  });
});

describe('createSection', () => {
  it('appends an empty section with a slug ID and the trimmed name', () => {
    const state = createSection(withSections(['default', 'Favorites', ['a']]), '  Planning & Shipping ');

    expect(state.sections.at(-1)).toEqual({ id: 'planning-shipping', name: 'Planning & Shipping', itemIds: [] });
    expectInvariant(state);
  });

  it('makes IDs unique and never reuses the default ID', () => {
    let state = createSection(emptyState(), 'Planning');
    state = createSection(state, 'planning');
    state = createSection(state, 'Default');
    state = createSection(state, '!!!');

    expect(state.sections.map((s) => [s.id, s.name])).toEqual([
      ['planning', 'Planning'],
      ['planning-2', 'planning'],
      ['default-2', 'Default'],
      ['section', '!!!'],
    ]);
  });

  it('reports the ID it will use', () => {
    const start = createSection(emptyState(), 'Work');
    const id = nextSectionId(start, 'Work');

    expect(id).toBe('work-2');
    expect(createSection(start, 'Work').sections.at(-1)?.id).toBe(id);
  });

  it('rejects a blank name', () => {
    expectRejection(() => createSection(emptyState(), '   '), 'invalid');
    expectRejection(() => nextSectionId(emptyState(), ''), 'invalid');
  });

  it('does not mutate its input', () => {
    const start = withSections(['default', 'Favorites', ['a']]);
    const copy = structuredClone(start);
    createSection(start, 'Work');
    expect(start).toEqual(copy);
  });
});

describe('renameSection', () => {
  it('renames a section, keeping its ID and items', () => {
    const start = withSections(['work', 'Work', ['a']]);

    const state = renameSection(start, 'work', ' Day job ');

    expect(state.sections).toEqual([{ id: 'work', name: 'Day job', itemIds: ['skill:user/a'] }]);
    expect(start.sections[0]?.name).toBe('Work');
  });

  it('renames the default section, which keeps receiving new favorites', () => {
    let state = renameSection(withSections(['default', 'Favorites', ['a']]), 'default', 'Inbox');
    state = addFavorite(state, 'skill:user/b', snapshot('b'), NOW);

    expect(state.sections).toEqual([{ id: 'default', name: 'Inbox', itemIds: ['skill:user/a', 'skill:user/b'] }]);
  });

  it('is a no-op for the same name', () => {
    const start = withSections(['work', 'Work', []]);
    expect(renameSection(start, 'work', 'Work ')).toBe(start);
  });

  it('rejects an unknown section and a blank name', () => {
    const start = withSections(['work', 'Work', []]);
    expectRejection(() => renameSection(start, 'nope', 'X'), 'not-found');
    expectRejection(() => renameSection(start, 'work', ' '), 'invalid');
  });
});

describe('moveSection', () => {
  const start = withSections(['a', 'A', []], ['b', 'B', []], ['c', 'C', []]);
  const order = (state: State) => state.sections.map((s) => s.id);

  it('moves a section to a position', () => {
    expect(order(moveSection(start, 'a', 2))).toEqual(['b', 'c', 'a']);
    expect(order(moveSection(start, 'c', 0))).toEqual(['c', 'a', 'b']);
    expect(order(moveSection(start, 'a', 1))).toEqual(['b', 'a', 'c']);
  });

  it('clamps out-of-range positions', () => {
    expect(order(moveSection(start, 'a', 99))).toEqual(['b', 'c', 'a']);
    expect(order(moveSection(start, 'c', -5))).toEqual(['c', 'a', 'b']);
    expect(order(moveSection(start, 'c', Number.NaN))).toEqual(['c', 'a', 'b']);
  });

  it('is a no-op when the section is already there', () => {
    expect(moveSection(start, 'b', 1)).toBe(start);
    expect(moveSection(start, 'c', 10)).toBe(start);
  });

  it('rejects an unknown section', () => {
    expectRejection(() => moveSection(start, 'nope', 0), 'not-found');
  });

  it('does not mutate its input', () => {
    const copy = structuredClone(start);
    moveSection(start, 'a', 2);
    expect(start).toEqual(copy);
  });
});

describe('deleteSection', () => {
  it('deletes an empty section', () => {
    const state = deleteSection(withSections(['default', 'Favorites', ['a']], ['work', 'Work', []]), 'work');
    expect(layout(state)).toEqual([['default', ['a']]]);
  });

  it('moves the favorites of a non-empty section to the end of the default section', () => {
    const start = withSections(['work', 'Work', ['b', 'c']], ['default', 'Favorites', ['a']]);

    const state = deleteSection(start, 'work');

    expect(layout(state)).toEqual([['default', ['a', 'b', 'c']]]);
    expect(state.favorites).toEqual(start.favorites);
    expectInvariant(state);
  });

  it('recreates the default section when it is gone', () => {
    const state = deleteSection(withSections(['work', 'Work', ['a']], ['play', 'Play', ['b']]), 'work');

    expect(state.sections).toEqual([
      { id: 'play', name: 'Play', itemIds: ['skill:user/b'] },
      { id: 'default', name: 'Favorites', itemIds: ['skill:user/a'] },
    ]);
    expectInvariant(state);
  });

  it('deletes the default section only while it is empty', () => {
    const empty = withSections(['default', 'Favorites', []], ['work', 'Work', ['a']]);
    expect(layout(deleteSection(empty, 'default'))).toEqual([['work', ['a']]]);

    const full = withSections(['default', 'Favorites', ['a']], ['work', 'Work', []]);
    expectRejection(() => deleteSection(full, 'default'), 'conflict');
  });

  it('rejects an unknown section', () => {
    expectRejection(() => deleteSection(withSections(['work', 'Work', []]), 'nope'), 'not-found');
  });

  it('does not mutate its input', () => {
    const start = withSections(['work', 'Work', ['b']], ['default', 'Favorites', ['a']]);
    const copy = structuredClone(start);
    deleteSection(start, 'work');
    expect(start).toEqual(copy);
  });
});

describe('moveFavorite', () => {
  const start = withSections(['default', 'Favorites', ['a', 'b', 'c']], ['work', 'Work', ['x', 'y']]);

  it('reorders within a section, with the position as the final index', () => {
    expect(layout(moveFavorite(start, 'skill:user/a', 'default', 2))[0]).toEqual(['default', ['b', 'c', 'a']]);
    expect(layout(moveFavorite(start, 'skill:user/c', 'default', 0))[0]).toEqual(['default', ['c', 'a', 'b']]);
    expect(layout(moveFavorite(start, 'skill:user/a', 'default', 1))[0]).toEqual(['default', ['b', 'a', 'c']]);
  });

  it('moves between sections to a position', () => {
    const state = moveFavorite(start, 'skill:user/b', 'work', 1);

    expect(layout(state)).toEqual([
      ['default', ['a', 'c']],
      ['work', ['x', 'b', 'y']],
    ]);
    expectInvariant(state);
  });

  it('appends when no position is given', () => {
    expect(layout(moveFavorite(start, 'skill:user/a', 'work'))).toEqual([
      ['default', ['b', 'c']],
      ['work', ['x', 'y', 'a']],
    ]);
    expect(layout(moveFavorite(start, 'skill:user/a', 'default'))[0]).toEqual(['default', ['b', 'c', 'a']]);
  });

  it('moves into an empty section', () => {
    const state = moveFavorite(createSection(start, 'Empty'), 'skill:user/x', 'empty', 0);

    expect(layout(state)).toEqual([
      ['default', ['a', 'b', 'c']],
      ['work', ['y']],
      ['empty', ['x']],
    ]);
  });

  it('clamps out-of-range positions', () => {
    expect(layout(moveFavorite(start, 'skill:user/a', 'work', 99))[1]).toEqual(['work', ['x', 'y', 'a']]);
    expect(layout(moveFavorite(start, 'skill:user/a', 'work', -3))[1]).toEqual(['work', ['a', 'x', 'y']]);
    expect(layout(moveFavorite(start, 'skill:user/a', 'default', 99))[0]).toEqual(['default', ['b', 'c', 'a']]);
  });

  it('is a no-op when the favorite is already at that position in that section', () => {
    expect(moveFavorite(start, 'skill:user/b', 'default', 1)).toBe(start);
    expect(moveFavorite(start, 'skill:user/c', 'default', 50)).toBe(start);
    expect(moveFavorite(start, 'skill:user/c', 'default')).toBe(start);
  });

  it('rejects an unknown favorite or section', () => {
    expectRejection(() => moveFavorite(start, 'skill:user/nope', 'work', 0), 'not-found');
    expectRejection(() => moveFavorite(start, 'skill:user/a', 'nope', 0), 'not-found');
  });

  it('does not mutate its input', () => {
    const copy = structuredClone(start);
    moveFavorite(start, 'skill:user/a', 'work', 0);
    expect(start).toEqual(copy);
  });
});

describe('setTeamMarketplace', () => {
  it('starts unset, meaning never asked', () => {
    expect(emptyState().teamMarketplace).toBeUndefined();
  });

  it('sets a trimmed name and source, dropping a blank source', () => {
    expect(setTeamMarketplace(emptyState(), { name: ' acme ', source: ' acme/plugins ' }).teamMarketplace).toEqual({
      name: 'acme',
      source: 'acme/plugins',
    });
    expect(setTeamMarketplace(emptyState(), { name: 'acme', source: '  ' }).teamMarketplace).toEqual({ name: 'acme' });
  });

  it('records a skip as null', () => {
    const state = setTeamMarketplace(emptyState(), null);
    expect(state.teamMarketplace).toBeNull();
    expect('teamMarketplace' in state).toBe(true);
  });

  it('replaces or clears an existing choice', () => {
    const acme = setTeamMarketplace(emptyState(), { name: 'acme' });
    expect(setTeamMarketplace(acme, { name: 'other' }).teamMarketplace).toEqual({ name: 'other' });
    expect(setTeamMarketplace(acme, null).teamMarketplace).toBeNull();
  });

  it('returns the same state when nothing changes', () => {
    const acme = setTeamMarketplace(emptyState(), { name: 'acme', source: 'acme/plugins' });
    expect(setTeamMarketplace(acme, { name: 'acme', source: 'acme/plugins' })).toBe(acme);
    const skipped = setTeamMarketplace(emptyState(), null);
    expect(setTeamMarketplace(skipped, null)).toBe(skipped);
  });

  it('rejects a blank name and leaves favorites alone', () => {
    expect(() => setTeamMarketplace(emptyState(), { name: '  ' })).toThrow(StateOperationError);
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);
    expect(setTeamMarketplace(start, { name: 'acme' })).toMatchObject({
      sections: start.sections,
      favorites: start.favorites,
    });
  });
});
