import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanCatalogWithWarnings } from '../catalog/scanner.js';
import { readMarketplace, withTeamMarketplace } from '../marketplace/reader.js';
import type { MarketplaceRead } from '../marketplace/types.js';
import { readTeamWorkflows, readWorkflowsDir, withWorkflows } from './reader.js';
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
