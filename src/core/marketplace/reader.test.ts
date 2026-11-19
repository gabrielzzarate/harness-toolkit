import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { scanCatalogWithWarnings } from '../catalog/scanner.js';
import {
  ADD_SOURCE_PLACEHOLDER,
  addCommand,
  installCommand,
  listMarketplaces,
  readMarketplace,
  summarize,
  withTeamMarketplace,
} from './reader.js';
import type { MarketplaceOk, MarketplaceRead } from './types.js';

const FIXTURES = resolve(import.meta.dirname, '../../../test/fixtures/marketplace');
const TEAM = join(FIXTURES, 'team-market');

// The registries hold absolute paths, so each test writes them into a temp
// dir pointing at the static marketplace fixtures.
let tmp: string;
let knownMarketplacesFile: string;
let installedPluginsFile: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-marketplace-'));
  knownMarketplacesFile = join(tmp, 'known_marketplaces.json');
  installedPluginsFile = join(tmp, 'installed_plugins.json');
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

async function writeKnown(registry: Record<string, unknown>) {
  await writeFile(knownMarketplacesFile, JSON.stringify(registry));
}

async function writeInstalled(keys: string[]) {
  const plugins = Object.fromEntries(
    keys.map((key) => [key, [{ scope: 'user', installPath: join(TEAM, 'plugins', key.split('@')[0]!) }]]),
  );
  await writeFile(installedPluginsFile, JSON.stringify({ version: 2, plugins }));
}

const TEAM_ENTRY = {
  source: { source: 'github', repo: 'acme/team-market' },
  installLocation: TEAM,
  lastUpdated: '2026-11-17T14:59:24.195Z',
};

async function readTeam(installed: string[] = ['shipping@team-market']): Promise<MarketplaceOk> {
  await writeKnown({ 'team-market': TEAM_ENTRY });
  await writeInstalled(installed);
  const read = await readMarketplace({ name: 'team-market', knownMarketplacesFile, installedPluginsFile });
  if (read.status !== 'ok') throw new Error(`expected ok, got ${read.status}`);
  return read;
}

function plugin(read: MarketplaceOk, name: string) {
  const found = read.plugins.find((p) => p.name === name);
  if (!found) throw new Error(`no plugin ${name}`);
  return found;
}

describe('commands', () => {
  it('builds the install command as /plugin install <plugin>@<marketplace>', () => {
    expect(installCommand('planning', 'team-market')).toBe('/plugin install planning@team-market');
  });

  it('builds the add command from a source, or a placeholder without one', () => {
    expect(addCommand('acme/team-market')).toBe('/plugin marketplace add acme/team-market');
    expect(addCommand(undefined)).toBe(`/plugin marketplace add ${ADD_SOURCE_PLACEHOLDER}`);
  });
});

describe('listMarketplaces', () => {
  it('lists registered marketplaces by name with their source and local copy', async () => {
    await writeKnown({
      zeta: { source: { source: 'git', url: 'https://git.example.com/zeta.git' } },
      'team-market': TEAM_ENTRY,
    });
    const { marketplaces, warnings } = await listMarketplaces(knownMarketplacesFile);
    expect(warnings).toEqual([]);
    expect(marketplaces).toEqual([
      { name: 'team-market', source: 'acme/team-market', dir: TEAM, lastUpdated: '2026-11-17T14:59:24.195Z' },
      // No installLocation: Claude Code's default clone folder next to the registry.
      { name: 'zeta', source: 'https://git.example.com/zeta.git', dir: join(tmp, 'marketplaces', 'zeta') },
    ]);
  });

  it('returns nothing for a missing registry, and a warning for a malformed one', async () => {
    expect(await listMarketplaces(knownMarketplacesFile)).toEqual({ marketplaces: [], warnings: [] });
    await writeFile(knownMarketplacesFile, '{ nope');
    const { marketplaces, warnings } = await listMarketplaces(knownMarketplacesFile);
    expect(marketplaces).toEqual([]);
    expect(warnings).toEqual([expect.stringContaining('Could not read the marketplace registry')]);
  });
});

describe('readMarketplace: not added yet', () => {
  it('reports not-added with a placeholder add command when nothing says where it lives', async () => {
    await writeKnown({ other: { installLocation: TEAM } });
    const read = await readMarketplace({ name: 'team-market', knownMarketplacesFile, installedPluginsFile });
    expect(read).toEqual({
      status: 'not-added',
      name: 'team-market',
      reason: "Claude Code hasn't added the team-market marketplace yet.",
      addCommand: `/plugin marketplace add ${ADD_SOURCE_PLACEHOLDER}`,
      warnings: [],
    });
  });

  it('uses the saved source in the add command', async () => {
    const read = await readMarketplace({
      name: 'team-market',
      source: 'acme/team-market',
      knownMarketplacesFile,
      installedPluginsFile,
    });
    expect(read).toMatchObject({ status: 'not-added', addCommand: '/plugin marketplace add acme/team-market' });
  });

  it('reports not-added when the registry is malformed', async () => {
    await writeFile(knownMarketplacesFile, 'not json');
    const read = await readMarketplace({ name: 'team-market', knownMarketplacesFile, installedPluginsFile });
    expect(read.status).toBe('not-added');
    expect(read.warnings).toEqual([expect.stringContaining('Could not read the marketplace registry')]);
  });

  it('reports not-added when the local copy is gone, using the registry source', async () => {
    await writeKnown({ 'team-market': { ...TEAM_ENTRY, installLocation: join(tmp, 'gone') } });
    const read = await readMarketplace({ name: 'team-market', knownMarketplacesFile, installedPluginsFile });
    expect(read).toMatchObject({
      status: 'not-added',
      reason: expect.stringContaining('local copy'),
      addCommand: '/plugin marketplace add acme/team-market',
    });
  });
});

describe('readMarketplace: a registered marketplace', () => {
  it('reads the marketplace details from its manifest and the registry', async () => {
    const read = await readTeam();
    expect(read.marketplace).toEqual({
      name: 'team-market',
      description: "Acme's shared Claude Code plugins",
      owner: 'Acme Platform Team',
      source: 'acme/team-market',
      dir: TEAM,
    });
  });

  it('lists every named plugin once, sorted, each with its install command', async () => {
    const read = await readTeam();
    expect(read.plugins.map((p) => p.name)).toEqual([
      'broken-json',
      'escapee',
      'inline',
      'missing-folder',
      'planning',
      'remote-tools',
      'shipping',
      'url-tools',
    ]);
    for (const p of read.plugins) expect(p.installCommand).toBe(`/plugin install ${p.name}@team-market`);
    expect(plugin(read, 'planning').description).toBe('Plan before you build');
    expect(read.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining('plugin #9'),
        expect.stringContaining('planning is listed twice'),
      ]),
    );
  });

  it('marks plugins installed from the installed-plugins registry', async () => {
    const read = await readTeam(['shipping@team-market', 'planning@some-other-market']);
    expect(plugin(read, 'shipping').installed).toBe(true);
    // Same plugin name from another marketplace doesn't count.
    expect(plugin(read, 'planning').installed).toBe(false);
    expect(read.plugins.filter((p) => p.installed).map((p) => p.name)).toEqual(['shipping']);
  });

  it('treats every plugin as not installed when the installed registry is missing', async () => {
    await writeKnown({ 'team-market': TEAM_ENTRY });
    const read = await readMarketplace({ name: 'team-market', knownMarketplacesFile, installedPluginsFile });
    expect(read.status === 'ok' && read.plugins.every((p) => !p.installed)).toBe(true);
  });

  it('reads items of local plugins as team items with team IDs and origin', async () => {
    const read = await readTeam();
    const items = plugin(read, 'planning').items;
    expect(items.map((item) => item.id).sort()).toEqual([
      'agent:team/planning:reviewer',
      'command:team/planning:plan',
      'skill:team/planning:grill',
    ]);
    const grill = items.find((item) => item.id === 'skill:team/planning:grill')!;
    expect(grill).toMatchObject({
      type: 'skill',
      scope: 'team',
      displayName: 'grill',
      invocationName: 'planning:grill',
      description: 'Interview me about a plan.',
      argumentHint: '[topic]',
      sourcePath: join(TEAM, 'plugins/planning/skills/grill/SKILL.md'),
      team: {
        marketplace: 'team-market',
        plugin: 'planning',
        installed: false,
        installCommand: '/plugin install planning@team-market',
      },
    });
    expect(grill.plugin).toBeUndefined();
    expect(plugin(read, 'shipping').items[0]?.team?.installed).toBe(true);
  });

  it('uses component paths from a non-strict marketplace entry', async () => {
    const read = await readTeam();
    expect(plugin(read, 'inline').items.map((item) => item.id)).toEqual(['skill:team/inline:only-this']);
  });

  it('lists external plugins by name and description only, with a note', async () => {
    const read = await readTeam();
    expect(plugin(read, 'remote-tools')).toMatchObject({
      description: 'Lives in its own repo',
      installed: false,
      source: { kind: 'external', label: 'GitHub acme/remote-tools' },
      items: [],
      note: expect.stringContaining('outside the marketplace'),
    });
    expect(plugin(read, 'url-tools').source).toEqual({
      kind: 'external',
      label: 'https://git.example.com/url-tools.git',
    });
  });

  it('resolves local sources inside the local copy', async () => {
    const read = await readTeam();
    expect(plugin(read, 'planning').source).toEqual({ kind: 'local', path: join(TEAM, 'plugins/planning') });
  });

  it('warns about missing folders, escaping paths, and malformed plugin manifests', async () => {
    const read = await readTeam();
    expect(plugin(read, 'missing-folder')).toMatchObject({ items: [], note: expect.any(String) });
    expect(plugin(read, 'escapee')).toMatchObject({ source: { kind: 'external' }, items: [] });
    // A broken plugin.json still lets the default folders be read.
    expect(plugin(read, 'broken-json').items.map((item) => item.id)).toEqual([
      'skill:team/broken-json:still-listed',
    ]);
    expect(read.warnings).toEqual(
      expect.arrayContaining([
        expect.stringContaining("missing-folder's folder"),
        expect.stringContaining('ignored plugin source ../outside'),
        expect.stringContaining('Plugin broken-json@team-market: could not read'),
      ]),
    );
  });

  it('returns no plugins and a warning for a malformed marketplace manifest', async () => {
    await writeKnown({
      broken: { installLocation: join(FIXTURES, 'broken-market') },
      listless: { installLocation: join(FIXTURES, 'no-plugins-list') },
    });
    for (const name of ['broken', 'listless']) {
      const read = await readMarketplace({ name, knownMarketplacesFile, installedPluginsFile });
      expect(read).toMatchObject({ status: 'ok', plugins: [] });
      expect(read.warnings).toEqual([expect.stringContaining(`Marketplace ${name}`)]);
    }
  });
});

describe('withTeamMarketplace', () => {
  async function catalogWithTeam(read: MarketplaceRead | undefined) {
    // shipping@team-market is installed, so the scanner lists it as a plugin.
    const base = await scanCatalogWithWarnings({ plugins: { registryFile: installedPluginsFile } });
    return withTeamMarketplace(base, read);
  }

  it('adds items of plugins not installed, and tags installed ones', async () => {
    const read = await readTeam();
    const { items } = await catalogWithTeam(read);
    const ids = items.map((item) => item.id);

    expect(ids).toContain('skill:team/planning:grill');
    expect(ids).toContain('skill:team/inline:only-this');
    // Installed: listed once, from the install path, as a plugin item.
    expect(ids).toContain('skill:plugin/shipping:ship');
    expect(ids).not.toContain('skill:team/shipping:ship');

    const ship = items.find((item) => item.id === 'skill:plugin/shipping:ship')!;
    expect(ship.scope).toBe('plugin');
    expect(ship.team).toEqual({
      marketplace: 'team-market',
      plugin: 'shipping',
      installed: true,
      installCommand: '/plugin install shipping@team-market',
    });
    expect(items.filter((item) => item.team && !item.team.installed).every((item) => item.scope === 'team')).toBe(
      true,
    );
    // Still in catalog order.
    expect(items.map((item) => item.type)).toEqual([...items.map((item) => item.type)].sort());
  });

  it('leaves plugin items from other marketplaces alone', async () => {
    const read = await readTeam(['shipping@elsewhere']);
    const { items } = await catalogWithTeam(read);
    const ship = items.find((item) => item.id === 'skill:plugin/shipping:ship')!;
    expect(ship.team).toBeUndefined();
    // Not installed from the team marketplace, so it's offered as a team item.
    expect(items.some((item) => item.id === 'skill:team/shipping:ship')).toBe(true);
  });

  it('turns a not-added marketplace into a catalog warning', async () => {
    await writeInstalled([]);
    const read = await readMarketplace({ name: 'nowhere', knownMarketplacesFile, installedPluginsFile });
    const { warnings } = await catalogWithTeam(read);
    expect(warnings).toEqual([expect.stringContaining("hasn't added the nowhere marketplace")]);
  });

  it('changes nothing without a team marketplace', async () => {
    await writeInstalled(['shipping@team-market']);
    const base = await scanCatalogWithWarnings({ plugins: { registryFile: installedPluginsFile } });
    expect(withTeamMarketplace(base, undefined)).toBe(base);
  });
});

describe('summarize', () => {
  it('drops item contents but keeps counts', async () => {
    const summary = summarize(await readTeam());
    if (summary.status !== 'ok') throw new Error('expected ok');
    const planning = summary.plugins.find((p) => p.name === 'planning')!;
    expect(planning.itemCount).toBe(3);
    expect('items' in planning).toBe(false);
  });
});
