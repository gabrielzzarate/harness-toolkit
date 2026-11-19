import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { CatalogItem, ItemType } from '../catalog/types.js';
import { readHistory, usageFromHistory } from './reader.js';
import type { History, HistoryEntry } from './types.js';
import { suggestFavorites } from './usage.js';

const HISTORY = resolve(import.meta.dirname, '../../../test/fixtures/history/history.jsonl');

// ---- Fixtures: plain catalog items ----------------------------------------

function base(type: ItemType, name: string): Omit<CatalogItem, 'id' | 'scope' | 'invocationName'> {
  return { type, displayName: name, description: '', frontmatter: {}, body: '', sourcePath: `/src/${name}`, warnings: [] };
}

function user(type: ItemType, name: string): CatalogItem {
  return { ...base(type, name), id: `${type}:user/${name}`, scope: 'user', invocationName: name };
}

function plugin(type: ItemType, pluginName: string, name: string, enabled = true): CatalogItem {
  return {
    ...base(type, name),
    id: `${type}:plugin/${pluginName}:${name}`,
    scope: 'plugin',
    invocationName: `${pluginName}:${name}`,
    plugin: { name: pluginName, marketplace: 'market', enabled },
  };
}

function project(type: ItemType, path: string, name: string): CatalogItem {
  return {
    ...base(type, name),
    id: `${type}:project/${path}/${name}`,
    scope: 'project',
    invocationName: name,
    project: { path, name: path.split('/').pop()! },
  };
}

function history(...entries: HistoryEntry[]): History {
  return { entries, malformedLines: 0 };
}

/** The item a single prompt maps to, or undefined if it counted as unmatched. */
function resolveOne(catalog: CatalogItem[], prompt: string, projectPath?: string): string | undefined {
  const summary = usageFromHistory(history({ prompt, timestamp: 1, project: projectPath }), catalog);
  return summary.items[0]?.itemId;
}

const GRILL = user('skill', 'grill-me');
const DEPLOY = user('command', 'deploy');

// ---- Counting ------------------------------------------------------------------

describe('usageFromHistory: counting', () => {
  it('counts each slash-command prompt toward its item, most used first', () => {
    const summary = usageFromHistory(
      history(
        { prompt: '/deploy', timestamp: 1 },
        { prompt: '/grill-me', timestamp: 2 },
        { prompt: '/deploy', timestamp: 3 },
        { prompt: 'deploy please', timestamp: 4 },
        { prompt: 'run /deploy now', timestamp: 5 },
      ),
      [DEPLOY, GRILL],
    );

    expect(summary.items.map((item) => [item.itemId, item.count])).toEqual([
      [DEPLOY.id, 2],
      [GRILL.id, 1],
    ]);
    expect(summary.promptCount).toBe(5);
    expect(summary.unmatched).toBe(0);
  });

  it('breaks count ties by the most recent use', () => {
    const summary = usageFromHistory(
      history({ prompt: '/deploy', timestamp: 1 }, { prompt: '/grill-me', timestamp: 2 }),
      [DEPLOY, GRILL],
    );
    expect(summary.items.map((item) => item.itemId)).toEqual([GRILL.id, DEPLOY.id]);
  });

  it('strips arguments, including multi-line ones', () => {
    const summary = usageFromHistory(
      history(
        { prompt: '/grill-me plan the launch', timestamp: 1 },
        { prompt: '/grill-me\nsecond line', timestamp: 2 },
        { prompt: '/grill-me\targs', timestamp: 3 },
        { prompt: '/grill-me-not-really', timestamp: 4 },
      ),
      [GRILL],
    );
    expect(summary.items).toEqual([expect.objectContaining({ itemId: GRILL.id, count: 3 })]);
    expect(summary.unmatched).toBe(1);
  });

  it('counts built-in and unknown commands as unmatched, and ignores file paths', () => {
    const summary = usageFromHistory(
      history(
        { prompt: '/clear' },
        { prompt: '/effort high' },
        { prompt: '/compact keep the plan' },
        { prompt: '/removed-skill' },
        { prompt: '/Users/me/screenshot.png what is this?' },
        { prompt: '/' },
        { prompt: ' /deploy' },
      ),
      [DEPLOY],
    );
    expect(summary.items).toEqual([]);
    expect(summary.unmatched).toBe(4);
  });
});

// ---- Recency and projects ------------------------------------------------------

describe('usageFromHistory: recency and projects', () => {
  it('records the latest timestamp regardless of file order', () => {
    const summary = usageFromHistory(
      history({ prompt: '/deploy', timestamp: 50 }, { prompt: '/deploy', timestamp: 20 }, { prompt: '/deploy' }),
      [DEPLOY],
    );
    expect(summary.items[0]).toMatchObject({ count: 3, lastUsedAt: 50 });
  });

  it('leaves lastUsedAt out when no use had a timestamp', () => {
    const summary = usageFromHistory(history({ prompt: '/deploy' }), [DEPLOY]);
    expect(summary.items[0]).toEqual({ itemId: DEPLOY.id, count: 1, projects: [] });
  });

  it('lists used items most recently used first', () => {
    const summary = usageFromHistory(
      history(
        { prompt: '/grill-me', timestamp: 30 },
        { prompt: '/deploy', timestamp: 10 },
        { prompt: '/deploy', timestamp: 20 },
      ),
      [DEPLOY, GRILL],
    );
    expect(summary.recentlyUsed).toEqual([GRILL.id, DEPLOY.id]);
  });

  it('breaks usage down per project, and summarizes each project', () => {
    const summary = usageFromHistory(
      history(
        { prompt: '/deploy', timestamp: 1, project: '/p/alpha' },
        { prompt: '/deploy', timestamp: 2, project: '/p/alpha' },
        { prompt: '/deploy', timestamp: 3, project: '/p/beta' },
        { prompt: '/deploy', timestamp: 4 },
        { prompt: '/grill-me', timestamp: 5, project: '/p/beta' },
        { prompt: '/grill-me', timestamp: 6, project: '/p/beta' },
      ),
      [DEPLOY, GRILL],
    );

    expect(summary.items.find((item) => item.itemId === DEPLOY.id)).toEqual({
      itemId: DEPLOY.id,
      count: 4,
      lastUsedAt: 4,
      // The prompt without a project counts toward the total only.
      projects: [
        { path: '/p/alpha', name: 'alpha', count: 2, lastUsedAt: 2 },
        { path: '/p/beta', name: 'beta', count: 1, lastUsedAt: 3 },
      ],
    });
    expect(summary.projects).toEqual([
      {
        path: '/p/beta',
        name: 'beta',
        count: 3,
        lastUsedAt: 6,
        items: [
          { itemId: GRILL.id, count: 2 },
          { itemId: DEPLOY.id, count: 1 },
        ],
      },
      { path: '/p/alpha', name: 'alpha', count: 2, lastUsedAt: 2, items: [{ itemId: DEPLOY.id, count: 2 }] },
    ]);
  });

  it('lists invocable items with no uses as never used, in catalog order', () => {
    const workflow = user('workflow', 'release-flow');
    const team: CatalogItem = { ...user('skill', 'team-skill'), id: 'skill:team/team-skill', scope: 'team' };
    const agent = user('agent', 'reviewer');
    const summary = usageFromHistory(history({ prompt: '/deploy' }), [agent, DEPLOY, GRILL, workflow, team]);
    expect(summary.neverUsed).toEqual([agent.id, GRILL.id]);
  });
});

// ---- Plugins and collisions -------------------------------------------------------

describe('usageFromHistory: plugin namespaces and collisions', () => {
  const pluginGrill = plugin('skill', 'matt', 'grill-me');
  const pluginOnly = plugin('skill', 'matt', 'tdd');
  const otherTdd = plugin('skill', 'other', 'tdd');

  it('maps /plugin:name to that plugin only', () => {
    const catalog = [GRILL, pluginGrill, otherTdd];
    expect(resolveOne(catalog, '/matt:grill-me some args')).toBe(pluginGrill.id);
    expect(resolveOne(catalog, '/other:grill-me')).toBeUndefined();
    expect(resolveOne(catalog, '/nope:grill-me')).toBeUndefined();
  });

  it('prefers a user item over a plugin item for a bare name', () => {
    expect(resolveOne([pluginGrill, GRILL], '/grill-me')).toBe(GRILL.id);
  });

  it('falls back to a plugin item for a bare name only one plugin has', () => {
    expect(resolveOne([pluginOnly], '/tdd')).toBe(pluginOnly.id);
    // Two plugins share it: ambiguous, so unmatched.
    const summary = usageFromHistory(history({ prompt: '/tdd' }), [pluginOnly, otherTdd]);
    expect(summary.items).toEqual([]);
    expect(summary.unmatched).toBe(1);
  });

  it('prefers an enabled plugin when a disabled one shares the bare name', () => {
    const disabled = plugin('skill', 'other', 'tdd', false);
    expect(resolveOne([pluginOnly, disabled], '/tdd')).toBe(pluginOnly.id);
  });

  it('prefers a skill over a command of the same name in the same scope', () => {
    const skill = user('skill', 'deploy');
    expect(resolveOne([DEPLOY, skill], '/deploy')).toBe(skill.id);
  });

  it('prefers a top-level command over a nested one with the same name', () => {
    const nested: CatalogItem = { ...user('command', 'deploy'), id: 'command:user/ops/deploy', displayName: 'ops/deploy' };
    expect(resolveOne([nested, DEPLOY], '/deploy')).toBe(DEPLOY.id);
  });
});

describe('usageFromHistory: project-scoped items', () => {
  const alphaDeploy = project('command', '/p/alpha', 'deploy');
  const monorepoDeploy = project('command', '/p/mono', 'deploy');
  const webDeploy = project('command', '/p/mono/apps/web', 'deploy');
  const alphaOnly = project('skill', '/p/alpha', 'release');

  it('matches project items only from prompts in that project', () => {
    expect(resolveOne([alphaOnly], '/release', '/p/alpha')).toBe(alphaOnly.id);
    expect(resolveOne([alphaOnly], '/release', '/p/beta')).toBeUndefined();
    expect(resolveOne([alphaOnly], '/release', '/p/alphabet')).toBeUndefined();
    expect(resolveOne([alphaOnly], '/release')).toBeUndefined();
  });

  it('picks the project item from the prompt’s own project when several projects have the name', () => {
    expect(resolveOne([alphaDeploy, monorepoDeploy], '/deploy', '/p/mono')).toBe(monorepoDeploy.id);
    expect(resolveOne([alphaDeploy, monorepoDeploy], '/deploy', '/p/alpha')).toBe(alphaDeploy.id);
  });

  it('sees items from parent projects, nearest first', () => {
    expect(resolveOne([monorepoDeploy], '/deploy', '/p/mono/packages/api')).toBe(monorepoDeploy.id);
    expect(resolveOne([monorepoDeploy, webDeploy], '/deploy', '/p/mono/apps/web/src')).toBe(webDeploy.id);
  });

  it('prefers a user command over a project one, as Claude Code does', () => {
    expect(resolveOne([alphaDeploy, DEPLOY], '/deploy', '/p/alpha')).toBe(DEPLOY.id);
  });

  it('prefers a project item over a plugin item', () => {
    const pluginDeploy = plugin('command', 'ops', 'deploy');
    expect(resolveOne([pluginDeploy, alphaDeploy], '/deploy', '/p/alpha')).toBe(alphaDeploy.id);
    expect(resolveOne([pluginDeploy, alphaDeploy], '/deploy', '/p/beta')).toBe(pluginDeploy.id);
  });
});

// ---- Agents ----------------------------------------------------------------

describe('usageFromHistory: agent mentions', () => {
  const reviewer = user('agent', 'reviewer');
  const projectReviewer = project('agent', '/p/alpha', 'reviewer');
  const pluginReviewer = plugin('agent', 'tools', 'reviewer');

  it('counts @agent-name and @"name (agent)" anywhere in the prompt, once per prompt', () => {
    const summary = usageFromHistory(
      history(
        { prompt: 'ask @agent-reviewer to look, then @agent-reviewer again.' },
        { prompt: '@"reviewer (agent)" check the diff' },
        { prompt: 'email someone@agent-reviewer.com' },
        { prompt: 'no mention of reviewer' },
      ),
      [reviewer],
    );
    expect(summary.items).toEqual([expect.objectContaining({ itemId: reviewer.id, count: 2 })]);
    expect(summary.unmatched).toBe(0);
  });

  it('counts an agent mention inside a slash-command prompt toward both', () => {
    const summary = usageFromHistory(history({ prompt: '/deploy then ask @agent-reviewer' }), [DEPLOY, reviewer]);
    expect(summary.items.map((item) => item.itemId).sort()).toEqual([DEPLOY.id, reviewer.id].sort());
  });

  it('prefers the project agent, then the user agent, then a plugin agent', () => {
    const catalog = [pluginReviewer, reviewer, projectReviewer];
    expect(resolveOne(catalog, '@agent-reviewer', '/p/alpha')).toBe(projectReviewer.id);
    expect(resolveOne(catalog, '@agent-reviewer', '/p/beta')).toBe(reviewer.id);
    expect(resolveOne([pluginReviewer], '@agent-reviewer')).toBe(pluginReviewer.id);
    expect(resolveOne(catalog, '@agent-tools:reviewer')).toBe(pluginReviewer.id);
  });

  it('does not match agents with slash commands, or commands with mentions', () => {
    expect(resolveOne([reviewer], '/reviewer')).toBeUndefined();
    expect(resolveOne([DEPLOY], '@agent-deploy')).toBeUndefined();
  });
});

// ---- History file edge cases ----------------------------------------------------

describe('usageFromHistory: history files', () => {
  it('reads usage from a history file, skipping malformed lines', async () => {
    const alphaDeploy = project('command', '/projects/alpha', 'deploy');
    const summary = usageFromHistory(await readHistory(HISTORY), [GRILL, alphaDeploy]);

    expect(summary.items).toEqual([
      {
        itemId: alphaDeploy.id,
        count: 1,
        lastUsedAt: 2000,
        // `/projects/alpha/` in the file is the same project.
        projects: [{ path: '/projects/alpha', name: 'alpha', count: 1, lastUsedAt: 2000 }],
      },
      {
        itemId: GRILL.id,
        count: 1,
        lastUsedAt: 1000,
        projects: [{ path: '/projects/alpha', name: 'alpha', count: 1, lastUsedAt: 1000 }],
      },
    ]);
    expect(summary.malformedLines).toBe(4);
    expect(summary.promptCount).toBe(6);
  });

  it('returns an empty summary for an empty history', () => {
    expect(usageFromHistory(history(), [GRILL])).toEqual({
      items: [],
      recentlyUsed: [],
      neverUsed: [GRILL.id],
      projects: [],
      unmatched: 0,
      promptCount: 0,
      malformedLines: 0,
    });
  });
});

// ---- Suggestions ----------------------------------------------------------------

describe('suggestFavorites', () => {
  const summary = usageFromHistory(
    history(
      ...Array.from({ length: 5 }, () => ({ prompt: '/deploy' })),
      ...Array.from({ length: 3 }, () => ({ prompt: '/grill-me' })),
      ...Array.from({ length: 2 }, () => ({ prompt: '/tdd' })),
    ),
    [DEPLOY, GRILL, user('skill', 'tdd')],
  );

  it('suggests items used at least three times that are not favorites, most used first', () => {
    expect(suggestFavorites(summary, () => false).map((item) => item.itemId)).toEqual([DEPLOY.id, GRILL.id]);
    expect(suggestFavorites(summary, (id) => id === DEPLOY.id).map((item) => item.itemId)).toEqual([GRILL.id]);
  });

  it('honors a custom threshold and limit', () => {
    expect(suggestFavorites(summary, () => false, { minUses: 2, limit: 2 })).toHaveLength(2);
    expect(suggestFavorites(summary, () => false, { minUses: 6 })).toEqual([]);
  });
});
