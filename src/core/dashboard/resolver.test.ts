import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '../catalog/types.js';
import { addFavorite, emptyState, snapshotOf } from '../state/operations.js';
import type { State } from '../state/types.js';
import { resolveDashboard } from './resolver.js';

const NOW = new Date('2026-11-17T12:00:00.000Z');

function item(id: string, overrides: Partial<CatalogItem> = {}): CatalogItem {
  const name = id.split('/').pop()!;
  return {
    id,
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

function favoriting(...items: CatalogItem[]): State {
  return items.reduce((state, it) => addFavorite(state, it.id, snapshotOf(it), NOW), emptyState());
}

describe('resolveDashboard', () => {
  it('has no sections or favorites for the empty state', () => {
    expect(resolveDashboard(emptyState(), [item('skill:user/a')])).toEqual({ sections: [], favoriteIds: [] });
  });

  it('turns favorites present in the catalog into cards', () => {
    const grill = item('skill:user/grill-me', { description: 'Interview me\n  about a plan.\n' });
    const reviewer = item('agent:user/reviewer', { type: 'agent', invocationName: 'reviewer' });

    const dashboard = resolveDashboard(favoriting(grill, reviewer), [grill, reviewer]);

    expect(dashboard).toEqual({
      sections: [
        {
          id: 'default',
          name: 'Favorites',
          cards: [
            {
              id: 'skill:user/grill-me',
              type: 'skill',
              scope: 'user',
              displayName: 'grill-me',
              invocationName: 'grill-me',
              description: 'Interview me about a plan.',
              trigger: '/grill-me',
              missing: false,
            },
            {
              id: 'agent:user/reviewer',
              type: 'agent',
              scope: 'user',
              displayName: 'reviewer',
              invocationName: 'reviewer',
              description: 'About reviewer',
              trigger: '@agent-reviewer',
              missing: false,
            },
          ],
        },
      ],
      favoriteIds: ['skill:user/grill-me', 'agent:user/reviewer'],
    });
  });

  it('uses current catalog data over the stored snapshot', () => {
    const before = item('skill:user/a', { description: 'Old' });
    const after = item('skill:user/a', { description: 'New', invocationName: 'a-renamed' });

    const card = resolveDashboard(favoriting(before), [after]).sections[0]?.cards[0];

    expect(card).toMatchObject({ description: 'New', trigger: '/a-renamed', missing: false });
  });

  it('flags favorites missing from the catalog, keeping their last-known info', () => {
    const gone = item('command:user/deploy', { type: 'command', description: 'Ships it.' });
    const kept = item('skill:user/kept');

    const dashboard = resolveDashboard(favoriting(gone, kept), [kept]);

    expect(dashboard.sections[0]?.cards).toEqual([
      {
        id: 'command:user/deploy',
        type: 'command',
        scope: 'user',
        displayName: 'deploy',
        invocationName: 'deploy',
        description: 'Ships it.',
        trigger: '/deploy',
        missing: true,
      },
      expect.objectContaining({ id: 'skill:user/kept', missing: false }),
    ]);
    expect(dashboard.favoriteIds).toEqual(['command:user/deploy', 'skill:user/kept']);
  });

  it('returns a missing card to normal when the item reappears', () => {
    const it1 = item('skill:user/a');
    const state = favoriting(it1);

    expect(resolveDashboard(state, []).sections[0]?.cards[0]?.missing).toBe(true);
    expect(resolveDashboard(state, [it1]).sections[0]?.cards[0]?.missing).toBe(false);
  });

  it('preserves section and card order from the state, not the catalog', () => {
    const a = item('skill:user/a');
    const b = item('skill:user/b');
    const c = item('skill:user/c');
    const base = favoriting(a, b, c);
    const state: State = {
      ...base,
      sections: [
        { id: 'work', name: 'Work', itemIds: ['skill:user/c', 'skill:user/a'] },
        { id: 'default', name: 'Favorites', itemIds: ['skill:user/b'] },
      ],
    };

    const dashboard = resolveDashboard(state, [a, b, c]);

    expect(dashboard.sections.map((s) => [s.name, s.cards.map((card) => card.id)])).toEqual([
      ['Work', ['skill:user/c', 'skill:user/a']],
      ['Favorites', ['skill:user/b']],
    ]);
    expect(dashboard.favoriteIds).toEqual(['skill:user/c', 'skill:user/a', 'skill:user/b']);
  });

  it('keeps empty sections', () => {
    const state: State = { ...emptyState(), sections: [{ id: 'default', name: 'Favorites', itemIds: [] }] };

    expect(resolveDashboard(state, [])).toEqual({
      sections: [{ id: 'default', name: 'Favorites', cards: [] }],
      favoriteIds: [],
    });
  });

  it('has no trigger for workflows', () => {
    const flow = item('workflow:team/plan', { type: 'workflow', scope: 'team' });
    const card = resolveDashboard(favoriting(flow), [flow]).sections[0]?.cards[0];

    expect(card?.trigger).toBeUndefined();
  });
});
