import { describe, expect, it } from 'vitest';
import type { CatalogItem, ItemType } from '../catalog/types.js';
import type { Workflow } from './parser.js';
import { resolveSteps, workflowItems, workflowsUsing, type WorkflowSource } from './resolve.js';

// ---- Fixtures: plain catalog items ----------------------------------------

function base(type: ItemType, name: string): Omit<CatalogItem, 'id' | 'scope' | 'invocationName'> {
  return { type, displayName: name, description: '', frontmatter: {}, body: '', sourcePath: `/src/${name}`, warnings: [] };
}

function user(type: ItemType, name: string): CatalogItem {
  return { ...base(type, name), id: `${type}:user/${name}`, scope: 'user', invocationName: name };
}

function plugin(type: ItemType, pluginName: string, name: string): CatalogItem {
  return {
    ...base(type, name),
    id: `${type}:plugin/${pluginName}:${name}`,
    scope: 'plugin',
    invocationName: `${pluginName}:${name}`,
    plugin: { name: pluginName, marketplace: 'market', enabled: true },
  };
}

function team(type: ItemType, pluginName: string, name: string): CatalogItem {
  return {
    ...base(type, name),
    id: `${type}:team/${pluginName}:${name}`,
    scope: 'team',
    invocationName: `${pluginName}:${name}`,
    team: {
      marketplace: 'acme',
      plugin: pluginName,
      installed: false,
      installCommand: `/plugin install ${pluginName}@acme`,
    },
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

const GRILL = user('skill', 'grill-me');
const GRILLING = plugin('skill', 'mattpocock-skills', 'grilling');
const PLUGIN_GRILL_ME = plugin('skill', 'other', 'grill-me');
const REVIEWER = user('agent', 'reviewer');
const PLAN = team('command', 'planning', 'plan');
const TEAM_REVIEWER = team('agent', 'planning', 'plan-reviewer');
const DEPLOY = project('command', '/work/app', 'deploy');
const CATALOG = [GRILL, GRILLING, PLUGIN_GRILL_ME, REVIEWER, PLAN, TEAM_REVIEWER, DEPLOY];

function resolveOne(use: string, catalog: CatalogItem[] = CATALOG) {
  return resolveSteps({ steps: [{ use }] }, catalog)[0]!;
}

describe('resolveSteps', () => {
  it('marks a step available when it resolves to an installed item, keeping its notes', () => {
    const [step] = resolveSteps({ steps: [{ use: '/grill-me', notes: 'First.' }] }, CATALOG);
    expect(step).toEqual({
      use: '/grill-me',
      notes: 'First.',
      status: 'available',
      item: { id: GRILL.id, type: 'skill', scope: 'user', displayName: 'grill-me', trigger: '/grill-me' },
    });
  });

  it('prefers a user item over a plugin item of the same name, like Claude Code', () => {
    expect(resolveOne('/grill-me')).toMatchObject({ item: { id: GRILL.id } });
    expect(resolveOne('/grill-me', [PLUGIN_GRILL_ME])).toMatchObject({
      status: 'available',
      item: { id: PLUGIN_GRILL_ME.id },
    });
  });

  it('resolves plugin-namespaced and bare plugin names', () => {
    expect(resolveOne('/mattpocock-skills:grilling')).toMatchObject({ status: 'available', item: { id: GRILLING.id } });
    expect(resolveOne('/grilling')).toMatchObject({ status: 'available', item: { id: GRILLING.id } });
    // A namespaced name is exact.
    expect(resolveOne('/other:grilling').status).toBe('not-found');
  });

  it('keeps the trigger as written, arguments included', () => {
    expect(resolveOne('/grilling the plan')).toMatchObject({
      item: { id: GRILLING.id, trigger: '/grilling the plan' },
    });
  });

  it('resolves agent mentions', () => {
    expect(resolveOne('@agent-reviewer')).toMatchObject({
      status: 'available',
      item: { id: REVIEWER.id, type: 'agent', trigger: '@agent-reviewer' },
    });
    expect(resolveOne('@"reviewer (agent)"')).toMatchObject({ item: { id: REVIEWER.id } });
    // A plain @-mention uses the agent's canonical trigger.
    expect(resolveOne('@reviewer')).toMatchObject({ item: { id: REVIEWER.id, trigger: '@agent-reviewer' } });
  });

  it('marks a step that resolves only to a team item not installed, with its install command', () => {
    expect(resolveOne('/plan')).toEqual({
      use: '/plan',
      status: 'not-installed',
      item: { id: PLAN.id, type: 'command', scope: 'team', displayName: 'plan', trigger: '/plan' },
      installCommand: '/plugin install planning@acme',
    });
    expect(resolveOne('/planning:plan')).toMatchObject({ status: 'not-installed', item: { id: PLAN.id } });
    expect(resolveOne('@agent-plan-reviewer')).toMatchObject({
      status: 'not-installed',
      item: { id: TEAM_REVIEWER.id },
      installCommand: '/plugin install planning@acme',
    });
  });

  it('prefers an installed item over a team item of the same name', () => {
    const installedPlan = user('command', 'plan');
    expect(resolveOne('/plan', [...CATALOG, installedPlan])).toMatchObject({
      status: 'available',
      item: { id: installedPlan.id },
    });
  });

  it('marks an unknown reference not found', () => {
    expect(resolveOne('/deploy-to-mars')).toEqual({ use: '/deploy-to-mars', status: 'not-found' });
    expect(resolveOne('@agent-nobody')).toEqual({ use: '@agent-nobody', status: 'not-found' });
    expect(resolveOne('not a reference at all')).toEqual({ use: 'not a reference at all', status: 'not-found' });
    expect(resolveOne('/Users/me/file.png')).toMatchObject({ status: 'not-found' });
  });

  it('resolves a full item ID exactly, with the item’s trigger', () => {
    expect(resolveOne(PLUGIN_GRILL_ME.id)).toMatchObject({
      status: 'available',
      item: { id: PLUGIN_GRILL_ME.id, trigger: '/other:grill-me' },
    });
    expect(resolveOne('skill:user/nope').status).toBe('not-found');
  });

  it('follows a plugin or team ID across installing and uninstalling', () => {
    // Written while the plugin wasn't installed; it is now.
    expect(resolveOne('skill:team/mattpocock-skills:grilling')).toMatchObject({
      status: 'available',
      item: { id: GRILLING.id },
    });
    // Written by someone who had it installed; you don't.
    expect(resolveOne('command:plugin/planning:plan')).toMatchObject({ status: 'not-installed', item: { id: PLAN.id } });
  });

  it('resolves a bare name as a skill or command, else an agent', () => {
    expect(resolveOne('grill-me')).toMatchObject({ item: { id: GRILL.id, trigger: '/grill-me' } });
    expect(resolveOne('reviewer')).toMatchObject({ item: { id: REVIEWER.id, trigger: '@agent-reviewer' } });
  });

  it('counts a project item as available when nothing installed everywhere matches', () => {
    expect(resolveOne('/deploy')).toMatchObject({ status: 'available', item: { id: DEPLOY.id, scope: 'project' } });
  });
});

// ---- Workflow items ------------------------------------------------------------

function source(name: string, workflow: Partial<Workflow>, extra: Partial<WorkflowSource> = {}): WorkflowSource {
  return {
    scope: 'team',
    name,
    workflow: { title: name, description: '', steps: [], body: '', ...workflow },
    sourcePath: `/acme/workflows/${name}.md`,
    warnings: [],
    ...extra,
  };
}

describe('workflowItems', () => {
  it('makes workflow:<scope>/<name> items with resolved steps', () => {
    const [item] = workflowItems(
      [
        source(
          'plan-to-issues',
          {
            title: 'Plan to issues',
            description: 'Idea to issues.',
            steps: [{ use: '/grill-me' }, { use: '/plan' }],
            body: 'When and why.',
          },
          { marketplace: 'acme', frontmatter: { title: 'Plan to issues' }, warnings: ['w'] },
        ),
      ],
      CATALOG,
    );
    expect(item).toMatchObject({
      id: 'workflow:team/plan-to-issues',
      type: 'workflow',
      scope: 'team',
      displayName: 'Plan to issues',
      invocationName: 'plan-to-issues',
      description: 'Idea to issues.',
      body: 'When and why.',
      frontmatter: { title: 'Plan to issues' },
      sourcePath: '/acme/workflows/plan-to-issues.md',
      warnings: ['w'],
      workflow: { marketplace: 'acme' },
    });
    expect(item?.workflow?.steps.map((step) => step.status)).toEqual(['available', 'not-installed']);
  });

  it('lets a step name another workflow by ID', () => {
    const items = workflowItems(
      [source('a', { steps: [{ use: 'workflow:personal/b' }] }), source('b', {}, { scope: 'personal' })],
      [],
    );
    expect(items[0]?.workflow?.steps[0]).toMatchObject({
      status: 'available',
      item: { id: 'workflow:personal/b', type: 'workflow' },
    });
    expect(items[0]?.workflow?.steps[0]).not.toHaveProperty('item.trigger');
  });
});

describe('workflowsUsing', () => {
  it('lists the workflows with a step that resolved to the item', () => {
    const items = [
      ...CATALOG,
      ...workflowItems(
        [
          source('one', { steps: [{ use: '/grill-me' }, { use: '/plan' }] }),
          source('two', { steps: [{ use: 'grill-me' }, { use: '/nope' }] }),
          source('three', { steps: [{ use: '/grilling' }] }),
        ],
        CATALOG,
      ),
    ];
    expect(workflowsUsing(GRILL.id, items).map((item) => item.id)).toEqual(['workflow:team/one', 'workflow:team/two']);
    expect(workflowsUsing(PLAN.id, items).map((item) => item.id)).toEqual(['workflow:team/one']);
    expect(workflowsUsing(REVIEWER.id, items)).toEqual([]);
  });
});
