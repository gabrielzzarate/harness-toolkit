import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '../catalog/types.js';
import { addFavorite, emptyState, refreshSnapshots, removeFavorite, snapshotOf } from './operations.js';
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
    });
  });
});

describe('refreshSnapshots', () => {
  it('updates snapshots of favorites that changed in the catalog', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshot('a'), NOW);

    const state = refreshSnapshots(start, [item('a', { description: 'New words' })]);

    expect(state.favorites['skill:user/a']).toEqual({
      addedAt: NOW.toISOString(),
      snapshot: { ...snapshot('a'), description: 'New words' },
    });
  });

  it('keeps the last-known snapshot of favorites missing from the catalog', () => {
    const start = addFavorite(emptyState(), 'skill:user/gone', snapshot('gone'), NOW);
    expect(refreshSnapshots(start, [])).toBe(start);
  });

  it('returns the same state when nothing changed', () => {
    const start = addFavorite(emptyState(), 'skill:user/a', snapshotOf(item('a')), NOW);
    expect(refreshSnapshots(start, [item('a'), item('other')])).toBe(start);
  });
});
