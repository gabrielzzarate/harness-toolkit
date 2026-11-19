import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanCatalogWithWarnings } from '../catalog/scanner.js';
import { readMarketplace, withTeamMarketplace } from '../marketplace/reader.js';
import { resolveDashboard } from '../dashboard/resolver.js';
import type { MarketplaceRead } from '../marketplace/types.js';
import { searchCatalog } from '../search/search.js';
import { addFavorite, createWorkflow, deleteWorkflow, emptyState, updateWorkflow } from '../state/operations.js';
import type { State } from '../state/types.js';
import {
  mergeWorkflowReads,
  personalWorkflowSources,
  readTeamWorkflows,
  readWorkflowsDir,
  withWorkflows,
} from './reader.js';
import { workflowsUsing } from './resolve.js';

const TEAM = resolve(import.meta.dirname, '../../../test/fixtures/marketplace/team-market');
const WORKFLOWS = join(TEAM, 'workflows');

let tmp: string;
let knownMarketplacesFile: string;
let installedPluginsFile: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-workflows-'));
  knownMarketplacesFile = join(tmp, 'known_marketplaces.json');
  installedPluginsFile = join(tmp, 'installed_plugins.json');
  await writeFile(knownMarketplacesFile, JSON.stringify({ 'team-market': { installLocation: TEAM } }));
  // shipping is installed; planning isn't.
  const installPath = join(TEAM, 'plugins', 'shipping');
  await writeFile(
    installedPluginsFile,
    JSON.stringify({ version: 2, plugins: { 'shipping@team-market': [{ scope: 'user', installPath }] } }),
  );
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

async function readTeam(name = 'team-market'): Promise<MarketplaceRead> {
  return readMarketplace({ name, knownMarketplacesFile, installedPluginsFile });
}

/** The composed catalog, as the server builds it. */
async function composedCatalog() {
  const team = await readTeam();
  const scan = await scanCatalogWithWarnings({ plugins: { registryFile: installedPluginsFile } });
  return withWorkflows(withTeamMarketplace(scan, team), await readTeamWorkflows(team));
}

describe('readWorkflowsDir', () => {
  it('parses each markdown file, skipping README.md and other files', async () => {
    const { sources, warnings } = await readWorkflowsDir(WORKFLOWS, { scope: 'team', marketplace: 'team-market' });
    expect(warnings).toEqual([]);
    expect(sources.map((source) => source.name)).toEqual(['broken', 'plan-to-ship', 'untitled']);
    const plan = sources.find((source) => source.name === 'plan-to-ship')!;
    expect(plan).toMatchObject({
      scope: 'team',
      marketplace: 'team-market',
      sourcePath: join(WORKFLOWS, 'plan-to-ship.md'),
      warnings: [],
      workflow: { title: 'Plan to ship', description: 'Grill the idea, plan it, review it, ship it.' },
    });
    expect(plan.workflow.steps).toHaveLength(5);
    expect(plan.workflow.steps[2]).toEqual({
      use: '@agent-plan-reviewer',
      notes: 'Ask for a review of the plan,\nnot the code.',
    });
  });

  it('keeps malformed workflows, with warnings', async () => {
    const { sources } = await readWorkflowsDir(WORKFLOWS, { scope: 'team' });
    const broken = sources.find((source) => source.name === 'broken')!;
    expect(broken.workflow).toMatchObject({ title: 'broken', steps: [], body: 'Still listed.' });
    expect(broken.warnings[0]).toMatch(/^Malformed frontmatter/);
    const untitled = sources.find((source) => source.name === 'untitled')!;
    expect(untitled.workflow.title).toBe('untitled');
    expect(untitled.warnings).toEqual(['No title; using the file name', '"steps" should be a list of steps; ignored']);
  });

  it('has no workflows and no warnings without a workflows folder', async () => {
    expect(await readWorkflowsDir(join(tmp, 'nope'), { scope: 'team' })).toEqual({ sources: [], warnings: [] });
  });
});

describe('readTeamWorkflows', () => {
  it('reads nothing without a team marketplace or when it is not added', async () => {
    expect(await readTeamWorkflows(undefined)).toEqual({ sources: [], warnings: [] });
    expect(await readTeamWorkflows(await readTeam('nowhere'))).toEqual({ sources: [], warnings: [] });
  });
});

describe('workflows in the composed catalog', () => {
  it('lists team workflows as workflow:team/<name> items', async () => {
    const { items } = await composedCatalog();
    const workflows = items.filter((item) => item.type === 'workflow');
    expect(workflows.map((item) => item.id)).toEqual([
      'workflow:team/broken',
      'workflow:team/plan-to-ship',
      'workflow:team/untitled',
    ]);
    expect(workflows.every((item) => item.scope === 'team' && item.workflow?.marketplace === 'team-market')).toBe(true);
    // Still in catalog order: by type, then name.
    expect(items.map((item) => item.type)).toEqual([...items.map((item) => item.type)].sort());
  });

  it('resolves steps against installed, team, and unknown items', async () => {
    const { items } = await composedCatalog();
    const plan = items.find((item) => item.id === 'workflow:team/plan-to-ship')!;
    expect(plan.workflow!.steps.map((step) => [step.use, step.status, step.status !== 'not-found' && step.item.id])).toEqual([
      ['/planning:grill', 'not-installed', 'skill:team/planning:grill'],
      ['/plan', 'not-installed', 'command:team/planning:plan'],
      ['@agent-plan-reviewer', 'not-installed', 'agent:team/planning:reviewer'],
      ['/shipping:ship', 'available', 'skill:plugin/shipping:ship'],
      ['/deploy-to-mars', 'not-found', false],
    ]);
    expect(plan.workflow!.steps[0]).toMatchObject({ installCommand: '/plugin install planning@team-market' });
  });

  it('finds the workflows that use an item', async () => {
    const { items } = await composedCatalog();
    expect(workflowsUsing('skill:plugin/shipping:ship', items).map((item) => item.id)).toEqual([
      'workflow:team/plan-to-ship',
    ]);
    expect(workflowsUsing('skill:team/inline:only-this', items)).toEqual([]);
  });

  it('adds nothing when the marketplace is not added', async () => {
    const team = await readTeam('nowhere');
    const scan = withTeamMarketplace(await scanCatalogWithWarnings({}), team);
    expect(withWorkflows(scan, await readTeamWorkflows(team))).toBe(scan);
  });
});

describe('personal workflows in the composed catalog (#15)', () => {
  const STATE_PATH = '/home/me/.config/harness-toolkit/state.json';
  const reviewSnapshot = {
    type: 'workflow' as const,
    scope: 'personal' as const,
    displayName: 'My review',
    invocationName: 'my-review',
    description: '',
  };

  function withPersonal(): State {
    const state = createWorkflow(emptyState(), {
      title: 'My review',
      description: 'Plan with the team, then ship.',
      steps: [
        { use: '/shipping:ship', notes: 'Ship it **first**.' },
        { use: '/planning:grill' },
        { use: 'workflow:team/plan-to-ship', notes: 'Then the team recipe.' },
        { use: '/nope' },
      ],
      body: 'When I review my own work.',
    });
    return createWorkflow(state, { title: 'Second', steps: [{ use: 'workflow:personal/my-review' }] });
  }

  /** The catalog as the server composes it: team workflows plus the state file's personal ones. */
  async function catalogWith(state: State) {
    const team = await readTeam();
    const scan = await scanCatalogWithWarnings({ plugins: { registryFile: installedPluginsFile } });
    const workflows = mergeWorkflowReads(await readTeamWorkflows(team), {
      sources: personalWorkflowSources(state.workflows, STATE_PATH),
      warnings: [],
    });
    return withWorkflows(withTeamMarketplace(scan, team), workflows);
  }

  it('lists them as workflow:personal/<name>, stored in the state file', async () => {
    const { items } = await catalogWith(withPersonal());
    const mine = items.filter((item) => item.scope === 'personal');
    expect(mine.map((item) => item.id)).toEqual(['workflow:personal/my-review', 'workflow:personal/second']);
    expect(mine[0]).toMatchObject({
      type: 'workflow',
      displayName: 'My review',
      invocationName: 'my-review',
      description: 'Plan with the team, then ship.',
      body: 'When I review my own work.',
      sourcePath: STATE_PATH,
      warnings: [],
    });
    expect(mine[0]!.workflow!.marketplace).toBeUndefined();
  });

  it('resolves their steps like team workflows, including references to other workflows', async () => {
    const { items } = await catalogWith(withPersonal());
    const review = items.find((item) => item.id === 'workflow:personal/my-review')!;
    expect(
      review.workflow!.steps.map((step) => [step.use, step.status, step.status !== 'not-found' && step.item.id]),
    ).toEqual([
      ['/shipping:ship', 'available', 'skill:plugin/shipping:ship'],
      ['/planning:grill', 'not-installed', 'skill:team/planning:grill'],
      ['workflow:team/plan-to-ship', 'available', 'workflow:team/plan-to-ship'],
      ['/nope', 'not-found', false],
    ]);
    expect(review.workflow!.steps[0]!.notes).toBe('Ship it **first**.');
    const second = items.find((item) => item.id === 'workflow:personal/second')!;
    expect(second.workflow!.steps[0]).toMatchObject({
      status: 'available',
      item: { id: 'workflow:personal/my-review' },
    });
  });

  it('shows up in "used in workflows" lists and in search', async () => {
    const { items } = await catalogWith(withPersonal());
    expect(workflowsUsing('skill:plugin/shipping:ship', items).map((item) => item.id)).toEqual([
      'workflow:personal/my-review',
      'workflow:team/plan-to-ship',
    ]);
    expect(workflowsUsing('workflow:team/plan-to-ship', items).map((item) => item.id)).toEqual([
      'workflow:personal/my-review',
    ]);
    expect(searchCatalog(items, 'my review').results[0]!.item.id).toBe('workflow:personal/my-review');
  });

  it('follows edits: a retitle keeps the ID, and the steps resolve again', async () => {
    const state = updateWorkflow(withPersonal(), 'my-review', {
      title: 'Renamed',
      steps: [{ use: '/planning:grill' }],
    });
    const { items } = await catalogWith(state);
    const review = items.find((item) => item.id === 'workflow:personal/my-review')!;
    expect(review.displayName).toBe('Renamed');
    expect(review.workflow!.steps.map((step) => step.status)).toEqual(['not-installed']);
  });

  it('adds nothing without personal workflows', async () => {
    const scan = await scanCatalogWithWarnings({});
    const read = mergeWorkflowReads(await readTeamWorkflows(await readTeam('nowhere')), {
      sources: personalWorkflowSources(undefined, STATE_PATH),
      warnings: [],
    });
    expect(withWorkflows(scan, read)).toBe(scan);
  });

  it('can be favorited onto the dashboard, and deleting one removes its card', async () => {
    let state = addFavorite(withPersonal(), 'workflow:personal/my-review', reviewSnapshot, new Date());
    let dashboard = resolveDashboard(state, (await catalogWith(state)).items);
    expect(dashboard.sections[0]!.cards).toEqual([
      expect.objectContaining({ id: 'workflow:personal/my-review', missing: false, stepCount: 4 }),
    ]);

    state = deleteWorkflow(state, 'my-review');
    dashboard = resolveDashboard(state, (await catalogWith(state)).items);
    expect(dashboard.favoriteIds).toEqual([]);
    expect(dashboard.sections[0]!.cards).toEqual([]);
  });

  it('becomes a ghost card only if it vanishes some other way (a hand-edited state file)', async () => {
    let state = addFavorite(withPersonal(), 'workflow:personal/my-review', reviewSnapshot, new Date());
    const { 'my-review': _gone, ...rest } = state.workflows!;
    state = { ...state, workflows: rest };
    const dashboard = resolveDashboard(state, (await catalogWith(state)).items);
    expect(dashboard.sections[0]!.cards[0]).toMatchObject({
      missing: true,
      unavailable: { origin: 'Your personal workflows' },
    });
  });
});
