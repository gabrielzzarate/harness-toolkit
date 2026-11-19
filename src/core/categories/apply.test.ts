import { describe, expect, it } from 'vitest';
import type { CatalogItem } from '../catalog/types.js';
import { marketplaceCategoryOf, withCategories } from './apply.js';

function item(overrides: Partial<CatalogItem>): CatalogItem {
  return {
    id: 'skill:user/x',
    type: 'skill',
    scope: 'user',
    displayName: 'x',
    invocationName: 'x',
    description: '',
    frontmatter: {},
    body: '',
    sourcePath: '/x/SKILL.md',
    warnings: [],
    ...overrides,
  };
}

const pluginCategories = new Map([
  ['sentry@claude-plugins-official', 'monitoring'],
  ['acme@acme-market', 'security'],
]);

describe('marketplaceCategoryOf', () => {
  it('looks up installed plugins by name and marketplace', () => {
    const installed = item({ scope: 'plugin', plugin: { name: 'sentry', marketplace: 'claude-plugins-official', enabled: true } });
    expect(marketplaceCategoryOf(installed, pluginCategories)).toBe('monitoring');
  });

  it("uses the team origin's manifest name for team items", () => {
    const team = item({
      scope: 'team',
      team: { marketplace: 'acme-market', plugin: 'acme', installed: false, installCommand: '' },
    });
    expect(marketplaceCategoryOf(team, pluginCategories)).toBe('security');
  });

  it('is undefined for user items', () => {
    expect(marketplaceCategoryOf(item({}), pluginCategories)).toBeUndefined();
  });
});

describe('withCategories', () => {
  it('sets category and source on every item and keeps scan warnings', () => {
    const scan = {
      items: [
        item({ id: 'skill:user/tdd', invocationName: 'tdd', displayName: 'tdd' }),
        item({
          id: 'skill:plugin/sentry:gizmo',
          scope: 'plugin',
          invocationName: 'sentry:gizmo',
          displayName: 'gizmo',
          plugin: { name: 'sentry', marketplace: 'claude-plugins-official', enabled: true },
        }),
        item({ id: 'skill:user/mine', invocationName: 'mine', frontmatter: { category: 'Writing & docs' } }),
      ],
      warnings: ['a source problem'],
    };
    const result = withCategories(scan, { overrides: { 'skill:user/tdd': 'debugging' }, pluginCategories });
    expect(result.warnings).toEqual(['a source problem']);
    expect(result.items.map((i) => [i.category, i.categorySource])).toEqual([
      ['debugging', 'override'],
      ['deploy', 'auto'],
      ['writing', 'frontmatter'],
    ]);
  });

  it("adds an unknown frontmatter category's warning to the item's own", () => {
    const scan = { items: [item({ warnings: ['Missing name'], frontmatter: { category: 'misc' } })], warnings: [] };
    const [result] = withCategories(scan, {}).items;
    expect(result!.warnings).toHaveLength(2);
    expect(result!.warnings[1]).toContain('"misc"');
    expect(result!.category).toBe('other');
  });
});
