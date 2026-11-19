import { describe, expect, it } from 'vitest';
import { withCategories } from '../categories/apply.js';
import type { CatalogItem } from '../catalog/types.js';
import {
  categoryOverridesOf,
  clearCategoryOverride,
  emptyState,
  setCategoryOverride,
  StateOperationError,
} from './operations.js';
import type { State } from './types.js';

// Category override ops (#30). In their own file so they don't collide with
// other work appending to operations.test.ts.

function teamItem(scope: 'team' | 'plugin', name = 'lint'): CatalogItem {
  return {
    id: `skill:${scope}/acme:${name}`,
    type: 'skill',
    scope,
    displayName: name,
    invocationName: `acme:${name}`,
    description: 'Lints the code.',
    frontmatter: {},
    body: '',
    sourcePath: `/x/${name}/SKILL.md`,
    warnings: [],
    team: { marketplace: 'acme-market', plugin: 'acme', installed: scope === 'plugin', installCommand: '/plugin install acme@acme-market' },
    ...(scope === 'plugin' && { plugin: { name: 'acme', marketplace: 'acme-market', enabled: true } }),
  };
}

describe('setCategoryOverride', () => {
  it('saves the category under the item ID', () => {
    const next = setCategoryOverride(emptyState(), 'skill:user/grill-me', 'research');
    expect(next.categoryOverrides).toEqual({ 'skill:user/grill-me': 'research' });
  });

  it('replaces an existing override and leaves others alone', () => {
    let state = setCategoryOverride(emptyState(), 'a', 'git');
    state = setCategoryOverride(state, 'b', 'testing');
    state = setCategoryOverride(state, 'a', 'security');
    expect(state.categoryOverrides).toEqual({ a: 'security', b: 'testing' });
  });

  it('is a no-op when nothing changes', () => {
    const state = setCategoryOverride(emptyState(), 'a', 'git');
    expect(setCategoryOverride(state, 'a', 'git')).toBe(state);
  });

  it('rejects unknown categories, labels included', () => {
    expect(() => setCategoryOverride(emptyState(), 'a', 'shipping')).toThrow(StateOperationError);
    expect(() => setCategoryOverride(emptyState(), 'a', 'Git & PRs')).toThrow(/Unknown category/);
  });

  it('does not mutate its input', () => {
    const state = emptyState();
    const frozen = JSON.stringify(state);
    setCategoryOverride(state, 'a', 'git');
    expect(JSON.stringify(state)).toBe(frozen);
  });

  it("replaces an override saved under the item's team↔plugin counterpart", () => {
    const state = setCategoryOverride(emptyState(), 'skill:team/acme:lint', 'testing');
    const next = setCategoryOverride(state, 'skill:plugin/acme:lint', 'code-review');
    expect(next.categoryOverrides).toEqual({ 'skill:plugin/acme:lint': 'code-review' });
  });
});

describe('clearCategoryOverride', () => {
  it('removes the override, and the field once empty', () => {
    let state = setCategoryOverride(emptyState(), 'a', 'git');
    state = setCategoryOverride(state, 'b', 'git');
    state = clearCategoryOverride(state, 'a');
    expect(state.categoryOverrides).toEqual({ b: 'git' });
    state = clearCategoryOverride(state, 'b');
    expect(state).toEqual(emptyState());
    expect('categoryOverrides' in state).toBe(false);
  });

  it('is a no-op for an item without one', () => {
    const state = emptyState();
    expect(clearCategoryOverride(state, 'a')).toBe(state);
  });

  it('also clears one saved under the team↔plugin counterpart', () => {
    const state = setCategoryOverride(emptyState(), 'skill:team/acme:lint', 'testing');
    expect(clearCategoryOverride(state, 'skill:plugin/acme:lint').categoryOverrides).toBeUndefined();
  });
});

describe('categoryOverridesOf', () => {
  it('treats a hand-edited non-object as no overrides', () => {
    const state = { ...emptyState(), categoryOverrides: ['nope'] } as unknown as State;
    expect(categoryOverridesOf(state)).toEqual({});
    expect(setCategoryOverride(state, 'a', 'git').categoryOverrides).toEqual({ a: 'git' });
  });
});

describe('overrides follow team↔plugin ID changes', () => {
  it('an override set on a team item still applies once its plugin is installed, and back', () => {
    const state = setCategoryOverride(emptyState(), 'skill:team/acme:lint', 'testing');
    const overrides = categoryOverridesOf(state);

    const installed = withCategories({ items: [teamItem('plugin')], warnings: [] }, { overrides });
    expect(installed.items[0]).toMatchObject({ id: 'skill:plugin/acme:lint', category: 'testing', categorySource: 'override' });

    const uninstalled = withCategories({ items: [teamItem('team')], warnings: [] }, { overrides });
    expect(uninstalled.items[0]).toMatchObject({ category: 'testing', categorySource: 'override' });
  });
});
