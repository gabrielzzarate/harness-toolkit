import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '../catalog/types.js';
import { fuzzyMatch, originLabel, searchCatalog, type SearchableItem } from './search.js';

function item(name: string, fields: Partial<CatalogItem> & Record<string, unknown> = {}): CatalogItem {
  return {
    id: `skill:user/${name}`,
    type: 'skill',
    scope: 'user',
    displayName: name,
    invocationName: name,
    description: '',
    frontmatter: {},
    body: '',
    sourcePath: `/x/${name}/SKILL.md`,
    warnings: [],
    ...fields,
  };
}

const names = (items: { item: SearchableItem }[]) => items.map((r) => r.item.invocationName);

describe('searchCatalog tiers', () => {
  it('ranks name matches above description matches above body matches', () => {
    const items = [
      item('body-hit', { body: 'Use this to deploy the thing.' }),
      item('desc-hit', { description: 'Helps you deploy safely' }),
      item('deploy'),
    ];
    const { results } = searchCatalog(items, 'deploy');
    expect(names(results)).toEqual(['deploy', 'desc-hit', 'body-hit']);
    expect(results.map((r) => r.tier)).toEqual(['name', 'description', 'body']);
  });

  it('keeps a weak name match above a strong description match', () => {
    const items = [
      item('exact-in-description', { description: 'review' }),
      item('rename-video-workflow'), // r..e..v..i..e..w scattered: a weak fuzzy name match
    ];
    const { results } = searchCatalog(items, 'review');
    expect(names(results)).toEqual(['rename-video-workflow', 'exact-in-description']);
  });

  it('ranks an item by its best tier only, and lists it once', () => {
    const items = [item('deploy', { description: 'deploy', body: 'deploy' }), item('other', { body: 'deploy' })];
    const { results, total } = searchCatalog(items, 'deploy');
    expect(names(results)).toEqual(['deploy', 'other']);
    expect(total).toBe(2);
  });

  it('orders by fuzzy score within a tier', () => {
    const items = [item('gather-ideas-later-loop'), item('grill-me'), item('grill')];
    const { results } = searchCatalog(items, 'grill');
    // exact > prefix of a short name > scattered subsequence
    expect(names(results)).toEqual(['grill', 'grill-me', 'gather-ideas-later-loop']);
  });

  it('prefers word-start and consecutive matches', () => {
    const items = [item('tagged-modules'), item('grill-me')];
    expect(names(searchCatalog(items, 'gm').results)).toEqual(['grill-me', 'tagged-modules']);
  });

  it('matches display names as well as invocation names', () => {
    const items = [item('pr', { displayName: 'Pull request writer' }), item('zzz')];
    const { results } = searchCatalog(items, 'pull');
    expect(names(results)).toEqual(['pr']);
    expect(results[0]!.tier).toBe('name');
    expect(results[0]!.nameMatch?.field).toBe('displayName');
  });

  it('excludes items that match nothing', () => {
    const items = [item('alpha', { description: 'one', body: 'two' })];
    expect(searchCatalog(items, 'zebra').results).toEqual([]);
  });
});

describe('fuzzy matching', () => {
  it('matches subsequences', () => {
    expect(fuzzyMatch('gme', 'grill-me')).toBeDefined();
    expect(fuzzyMatch('tdd', 'test-driven-development')).toBeDefined();
    expect(fuzzyMatch('emg', 'grill-me')).toBeUndefined();
  });

  it('reports matched positions for highlighting', () => {
    expect(fuzzyMatch('gm', 'grill-me')?.positions).toEqual([0, 6]);
    expect(fuzzyMatch('me', 'grill-me')?.positions).toEqual([6, 7]);
  });

  it('is case-insensitive in both directions', () => {
    const items = [item('CodeReview'), item('lower', { description: 'Run The TESTS' })];
    expect(names(searchCatalog(items, 'codereview').results)).toEqual(['CodeReview']);
    expect(names(searchCatalog(items, 'CODEREVIEW').results)).toEqual(['CodeReview']);
    expect(names(searchCatalog(items, 'the tests').results)).toEqual(['lower']);
  });

  it('treats camelCase humps as word starts', () => {
    const items = [item('scrambled'), item('scanDir')];
    expect(names(searchCatalog(items, 'sd').results)).toEqual(['scanDir', 'scrambled']);
  });

  it('ignores whitespace and a leading trigger character in name queries', () => {
    const items = [item('grill-me'), item('agent-x', { type: 'agent', id: 'agent:user/agent-x' })];
    expect(names(searchCatalog(items, 'grill me').results)).toEqual(['grill-me']);
    expect(names(searchCatalog(items, '/grill').results)).toEqual(['grill-me']);
    expect(names(searchCatalog(items, '@agent-x').results)).toEqual(['agent-x']);
  });

  it('matches description terms fuzzily within a word, but body terms only as substrings', () => {
    const items = [
      item('a', { description: 'Code review helper' }),
      item('b', { body: 'A long body about reviewing code' }),
    ];
    expect(names(searchCatalog(items, 'rvw').results)).toEqual(['a']);
    expect(names(searchCatalog(items, 'reviewing').results)).toEqual(['b']);
  });

  it('requires every term for description and body matches', () => {
    const items = [item('a', { description: 'deploy to staging' }), item('b', { description: 'deploy to prod' })];
    expect(names(searchCatalog(items, 'deploy staging').results)).toEqual(['a']);
  });
});

describe('namespaced plugin names', () => {
  const plugin = (name: string) =>
    item(name, { id: `skill:plugin/${name}`, scope: 'plugin' });

  it('matches the part after the namespace as a word start', () => {
    const items = [plugin('mattpocock-skills:grilling'), plugin('other:tagging')];
    expect(names(searchCatalog(items, 'grilling').results)).toEqual(['mattpocock-skills:grilling']);
  });

  it('matches the full namespaced name, colon included', () => {
    const items = [plugin('mattpocock-skills:grilling'), plugin('vercel:deploy')];
    expect(names(searchCatalog(items, 'vercel:deploy').results)).toEqual(['vercel:deploy']);
    expect(names(searchCatalog(items, 'mp:gr').results)).toEqual(['mattpocock-skills:grilling']);
  });

  it('ranks the unnamespaced user item above the plugin item with the same short name', () => {
    const items = [plugin('mattpocock-skills:grilling'), item('grilling')];
    expect(names(searchCatalog(items, 'grilling').results)).toEqual(['grilling', 'mattpocock-skills:grilling']);
  });
});

describe('empty query', () => {
  const items = [item('charlie'), item('alpha'), item('Bravo'), item('delta')];

  it('lists favorites first, then the rest, each alphabetical', () => {
    const favoriteIds = new Set(['skill:user/delta', 'skill:user/charlie']);
    const { results } = searchCatalog(items, '   ', { favoriteIds });
    expect(names(results)).toEqual(['charlie', 'delta', 'alpha', 'Bravo']);
    expect(results.every((r) => r.tier === undefined)).toBe(true);
  });

  it('is alphabetical (case-insensitive) with no favorites', () => {
    expect(names(searchCatalog(items, '').results)).toEqual(['alpha', 'Bravo', 'charlie', 'delta']);
  });
});

describe('ties and limits', () => {
  it('breaks score ties with favorites, then alphabetically', () => {
    const items = [item('zed', { description: 'shared words' }), item('amy', { description: 'shared words' }), item('kim', { description: 'shared words' })];
    const { results } = searchCatalog(items, 'shared', { favoriteIds: new Set(['skill:user/zed']) });
    expect(names(results)).toEqual(['zed', 'amy', 'kim']);
  });

  it('limits results but reports the total', () => {
    const items = Array.from({ length: 120 }, (_, i) => item(`item-${String(i).padStart(3, '0')}`));
    const { results, total } = searchCatalog(items, 'item', { limit: 50 });
    expect(results).toHaveLength(50);
    expect(total).toBe(120);
    expect(results[0]!.item.invocationName).toBe('item-000');
  });
});

describe('originLabel', () => {
  it('shows the scope alone for user items', () => {
    expect(originLabel(item('a'))).toBe('user');
  });

  it('reads a plugin name from optional fields, falling back to the namespace', () => {
    expect(originLabel(item('x:a', { scope: 'plugin', pluginName: 'superpowers' }))).toBe('plugin · superpowers');
    expect(originLabel(item('x:a', { scope: 'plugin', plugin: { name: 'superpowers' } }))).toBe('plugin · superpowers');
    expect(originLabel(item('mattpocock-skills:grilling', { scope: 'plugin' }))).toBe('plugin · mattpocock-skills');
  });

  it('shows the project name, or the last segment of its path', () => {
    expect(originLabel(item('a', { scope: 'project', projectName: 'web' }))).toBe('project · web');
    expect(originLabel(item('a', { scope: 'project', projectPath: '/Users/me/code/my-app/' }))).toBe('project · my-app');
    expect(originLabel(item('a', { scope: 'project' }))).toBe('project');
  });
});
