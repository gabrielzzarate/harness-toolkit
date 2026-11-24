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
              source: 'your Claude config',
              favoritedAt: NOW.toISOString(),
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
              source: 'your Claude config',
              favoritedAt: NOW.toISOString(),
              missing: false,
            },
          ],
        },
      ],
      favoriteIds: ['skill:user/grill-me', 'agent:user/reviewer'],
    });
  });

  it('names where each card comes from and carries its category', () => {
    const plugin = item('skill:plugin/toolkit:lint', {
      scope: 'plugin',
      plugin: { name: 'toolkit', marketplace: 'market', enabled: true },
      category: 'code-review',
    });
    const synced = item('skill:plugin/anthropic-skills:morning', {
      scope: 'plugin',
      plugin: { name: 'anthropic-skills', marketplace: 'claude.ai', enabled: true },
    });
    const project = item('command:project/app/ship', {
      type: 'command',
      scope: 'project',
      project: { path: '/code/app', name: 'app' },
    });
    const personal = item('workflow:personal/release', { type: 'workflow', scope: 'personal' });

    const cards = resolveDashboard(favoriting(plugin, synced, project, personal), [plugin, synced, project, personal])
      .sections[0]?.cards;

    expect(cards?.map((card) => [card.source, card.category])).toEqual([
      ['toolkit', 'code-review'],
      ['claude.ai', undefined],
      ['app', undefined],
      ['your workflows', undefined],
    ]);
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
        favoritedAt: NOW.toISOString(),
        missing: true,
        unavailable: {
          origin: 'Your Claude config',
          hint: 'Restore /claude/skills/deploy/SKILL.md to bring it back. If you renamed it, favorite the new name and remove this card.',
        },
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

  it('shows a reappeared item with its current data and no unavailable info', () => {
    const before = item('skill:user/a', { description: 'Old' });
    const state = favoriting(before);
    const back = item('skill:user/a', { description: 'Back again', invocationName: 'a2' });

    const card = resolveDashboard(state, [back]).sections[0]?.cards[0];

    expect(card).toEqual({
      id: 'skill:user/a',
      type: 'skill',
      scope: 'user',
      displayName: 'a',
      invocationName: 'a2',
      description: 'Back again',
      trigger: '/a2',
      source: 'your Claude config',
      favoritedAt: NOW.toISOString(),
      missing: false,
    });
  });

  it('orders mixed ghost and normal cards as stored, across sections', () => {
    const [a, b, c, d] = ['a', 'b', 'c', 'd'].map((n) => item(`skill:user/${n}`)) as [
      CatalogItem,
      CatalogItem,
      CatalogItem,
      CatalogItem,
    ];
    const base = favoriting(a, b, c, d);
    const state: State = {
      ...base,
      sections: [
        { id: 'work', name: 'Work', itemIds: ['skill:user/d', 'skill:user/a', 'skill:user/c'] },
        { id: 'default', name: 'Favorites', itemIds: ['skill:user/b'] },
      ],
    };

    const dashboard = resolveDashboard(state, [b, c]);

    expect(dashboard.sections.map((s) => s.cards.map((card) => [card.id, card.missing]))).toEqual([
      [
        ['skill:user/d', true],
        ['skill:user/a', true],
        ['skill:user/c', false],
      ],
      [['skill:user/b', false]],
    ]);
    expect(dashboard.favoriteIds).toEqual(['skill:user/d', 'skill:user/a', 'skill:user/c', 'skill:user/b']);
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

  it('counts a workflow’s steps', () => {
    const flow = item('workflow:team/plan', {
      type: 'workflow',
      scope: 'team',
      workflow: {
        steps: [
          { use: '/a', status: 'not-found' },
          { use: '/b', status: 'not-found' },
        ],
      },
    });
    const grill = item('skill:user/grill-me');
    const cards = resolveDashboard(favoriting(flow, grill), [flow, grill]).sections[0]?.cards;

    expect(cards?.map((card) => card.stepCount)).toEqual([2, undefined]);
  });
});

describe('ghost cards', () => {
  /** The only card of a dashboard where `favorite` was favorited and then disappeared. */
  function ghostOf(favorite: CatalogItem, options?: Parameters<typeof resolveDashboard>[2]) {
    return resolveDashboard(favoriting(favorite), [], options).sections[0]?.cards[0];
  }

  /** A state whose only favorite has the given (possibly hand-edited) snapshot. */
  function ghostFromSnapshot(id: string, snapshot: Record<string, unknown> | undefined) {
    const state = {
      version: 1,
      sections: [{ id: 'default', name: 'Favorites', itemIds: [id] }],
      favorites: snapshot ? { [id]: { addedAt: NOW.toISOString(), snapshot } } : {},
    } as unknown as State;
    return resolveDashboard(state, []).sections[0]?.cards[0];
  }

  it('keeps the last-known name, type, and origin', () => {
    const gone = item('agent:user/reviewer', {
      type: 'agent',
      displayName: 'Code Reviewer',
      invocationName: 'reviewer',
      description: 'Reviews\ncode.',
    });

    expect(ghostOf(gone)).toMatchObject({
      id: 'agent:user/reviewer',
      type: 'agent',
      scope: 'user',
      displayName: 'Code Reviewer',
      description: 'Reviews code.',
      missing: true,
      unavailable: { origin: 'Your Claude config' },
    });
  });

  it('tells you to restore a user item’s file, shortening the home directory', () => {
    const gone = item('skill:user/grill-me', { sourcePath: '/Users/me/.claude/skills/grill-me/SKILL.md' });

    expect(ghostOf(gone, { homeDir: '/Users/me' })?.unavailable).toEqual({
      origin: 'Your Claude config',
      hint: 'Restore ~/.claude/skills/grill-me/SKILL.md to bring it back. If you renamed it, favorite the new name and remove this card.',
    });
    expect(ghostOf(gone, { homeDir: '/Users/someone-else' })?.unavailable?.hint).toContain(
      'Restore /Users/me/.claude/skills/grill-me/SKILL.md',
    );
  });

  it('guesses the conventional path for user items saved without one', () => {
    const base = { displayName: 'x', invocationName: 'x', description: '' };

    expect(ghostFromSnapshot('skill:user/s', { ...base, type: 'skill', scope: 'user' })?.unavailable?.hint).toMatch(
      /^Restore ~\/\.claude\/skills\/s\/SKILL\.md /,
    );
    expect(
      ghostFromSnapshot('command:user/frontend/build', { ...base, type: 'command', scope: 'user' })?.unavailable?.hint,
    ).toMatch(/^Restore ~\/\.claude\/commands\/frontend\/build\.md /);
    expect(ghostFromSnapshot('agent:user/rev', { ...base, type: 'agent', scope: 'user' })?.unavailable?.hint).toMatch(
      /^Restore ~\/\.claude\/agents\/rev\.md /,
    );
  });

  it('gives the plugin install command when the plugin and marketplace are known', () => {
    const gone = {
      ...item('skill:plugin/mattpocock-skills:grilling', {
        scope: 'plugin',
        displayName: 'grilling',
        invocationName: 'mattpocock-skills:grilling',
      }),
      plugin: { name: 'mattpocock-skills', marketplace: 'mattpocock', enabled: true },
    };

    expect(ghostOf(gone)).toMatchObject({
      trigger: '/mattpocock-skills:grilling',
      missing: true,
      unavailable: {
        origin: 'Plugin mattpocock-skills (from mattpocock)',
        hint: 'Reinstall the mattpocock-skills plugin to bring it back.',
        command: '/plugin install mattpocock-skills@mattpocock',
      },
    });
  });

  it('names the plugin without a command when the marketplace is unknown', () => {
    const gone = item('skill:plugin/toolkit:deploy', { scope: 'plugin', invocationName: 'toolkit:deploy' });

    expect(ghostOf(gone)?.unavailable).toEqual({
      origin: 'Plugin toolkit',
      hint: 'Reinstall the toolkit plugin from its marketplace with /plugin.',
    });
  });

  it('degrades gracefully for project items and items with no snapshot', () => {
    const project = item('command:project/work/app/deploy', {
      type: 'command',
      scope: 'project',
      sourcePath: '/work/app/.claude/commands/deploy.md',
    });
    expect(ghostOf(project)?.unavailable).toEqual({
      origin: 'A project',
      hint: 'Restore /work/app/.claude/commands/deploy.md, or check that the project still exists.',
    });

    expect(ghostFromSnapshot('skill:plugin/toolkit:x', undefined)).toMatchObject({
      displayName: 'toolkit:x',
      scope: 'plugin',
      missing: true,
      unavailable: { origin: 'Plugin toolkit', hint: 'Reinstall the toolkit plugin from its marketplace with /plugin.' },
    });
    expect(ghostFromSnapshot('nonsense', undefined)?.unavailable).toMatchObject({ origin: 'Your Claude config' });
  });

  it('ignores malformed origin fields in a hand-edited snapshot', () => {
    const card = ghostFromSnapshot('skill:plugin/toolkit:x', {
      type: 'skill',
      scope: 'plugin',
      displayName: 'x',
      invocationName: 'toolkit:x',
      description: '',
      sourcePath: 42,
      plugin: 'toolkit',
    });

    expect(card?.unavailable).toEqual({
      origin: 'Plugin toolkit',
      hint: 'Reinstall the toolkit plugin from its marketplace with /plugin.',
    });
  });

  it('tells team and personal items apart', () => {
    const team = item('workflow:team/plan', { type: 'workflow', scope: 'team' });
    const personal = item('workflow:personal/mine', { type: 'workflow', scope: 'personal' });

    expect(ghostOf(team)?.unavailable?.origin).toBe('Team marketplace');
    expect(ghostOf(personal)?.unavailable?.origin).toBe('Your personal workflows');
  });
});
