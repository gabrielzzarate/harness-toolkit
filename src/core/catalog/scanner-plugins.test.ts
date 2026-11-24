import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { claudeConfigRoots, scanCatalogWithWarnings, type ScanRoots } from './scanner.js';
import { triggerSyntax } from './trigger.js';

const FIXTURES = resolve(import.meta.dirname, '../../../test/fixtures');
const USER_DIR = join(FIXTURES, 'claude-config');
const PLUGINS = join(FIXTURES, 'plugins');

// The registry holds absolute install paths, so each test writes one into a
// temp dir pointing at the static plugin fixtures.
let tmp: string;
beforeEach(async () => {
  tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-plugins-'));
});
afterEach(() => rm(tmp, { recursive: true, force: true }));

function install(path: string, extra: Record<string, unknown> = {}) {
  return [{ scope: 'user', installPath: join(PLUGINS, path), ...extra }];
}

async function writeRegistry(plugins: Record<string, unknown>, enabledPlugins?: Record<string, boolean>) {
  const registryFile = join(tmp, 'installed_plugins.json');
  await writeFile(registryFile, JSON.stringify({ version: 2, plugins }));
  const settingsFile = join(tmp, 'settings.json');
  if (enabledPlugins) await writeFile(settingsFile, JSON.stringify({ enabledPlugins }));
  return { registryFile, settingsFile };
}

async function scan(roots: ScanRoots) {
  const result = await scanCatalogWithWarnings(roots);
  return { ...result, byId: new Map(result.items.map((item) => [item.id, item])) };
}

describe('scanCatalog: plugin items', () => {
  it('namespaces IDs and invocation names with the plugin name', async () => {
    const plugins = await writeRegistry({ 'toolkit@market': install('toolkit', { version: '1.2.0' }) });
    const { byId, warnings } = await scan({ plugins });

    expect(warnings).toEqual([]);
    expect(byId.get('skill:plugin/toolkit:plugin-skill')).toEqual({
      id: 'skill:plugin/toolkit:plugin-skill',
      type: 'skill',
      scope: 'plugin',
      displayName: 'plugin-skill',
      invocationName: 'toolkit:plugin-skill',
      description: 'Only in the toolkit plugin.',
      argumentHint: '[target]',
      frontmatter: {
        name: 'plugin-skill',
        description: 'Only in the toolkit plugin.',
        'argument-hint': '[target]',
      },
      body: 'Does plugin things.\n',
      sourcePath: join(PLUGINS, 'toolkit/skills/plugin-skill/SKILL.md'),
      warnings: [],
      // The registry's version wins over the manifest's.
      plugin: { name: 'toolkit', marketplace: 'market', version: '1.2.0', enabled: true },
    });
  });

  it('scans the default skills, commands, and agents folders', async () => {
    const plugins = await writeRegistry({ 'toolkit@market': install('toolkit') });
    const { items } = await scan({ plugins });

    expect(items.map((item) => [item.id, item.invocationName])).toEqual([
      ['agent:plugin/toolkit:normal-agent', 'toolkit:normal-agent'],
      ['command:plugin/toolkit:normal-command', 'toolkit:normal-command'],
      ['command:plugin/toolkit:ops/deploy', 'toolkit:deploy'],
      ['skill:plugin/toolkit:normal-skill', 'toolkit:normal-skill'],
      ['skill:plugin/toolkit:plugin-skill', 'toolkit:plugin-skill'],
    ]);
  });

  it('produces namespaced trigger syntax', async () => {
    const plugins = await writeRegistry({ 'toolkit@market': install('toolkit') });
    const { byId } = await scan({ plugins });

    expect(triggerSyntax(byId.get('skill:plugin/toolkit:plugin-skill')!)).toBe('/toolkit:plugin-skill');
    expect(triggerSyntax(byId.get('agent:plugin/toolkit:normal-agent')!)).toBe('@agent-toolkit:normal-agent');
  });

  it('lists same-named user and plugin items separately, labelled by origin', async () => {
    const plugins = await writeRegistry({ 'toolkit@market': install('toolkit') });
    const { items } = await scan({ userDir: USER_DIR, plugins });

    const named = (name: string) =>
      items
        .filter((item) => item.displayName === name)
        .map((item) => [item.id, item.scope, item.invocationName, item.plugin?.name]);

    expect(named('normal-skill')).toEqual([
      ['skill:plugin/toolkit:normal-skill', 'plugin', 'toolkit:normal-skill', 'toolkit'],
      ['skill:user/normal-skill', 'user', 'normal-skill', undefined],
    ]);
    expect(named('normal-command')).toHaveLength(2);
    expect(named('normal-agent')).toHaveLength(2);
  });

  it('uses the manifest name as the namespace and its paths in place of the default folders', async () => {
    const plugins = await writeRegistry({ 'curated-pkg@other': install('curated') });
    const { items, warnings } = await scan({ plugins });

    expect(items.map((item) => [item.id, item.invocationName])).toEqual([
      ['agent:plugin/curated:listed', 'curated:listed-agent'],
      ['command:plugin/curated:listed', 'curated:listed'],
      ['skill:plugin/curated:listed', 'curated:listed'],
    ]);
    expect(items[0]?.plugin).toEqual({ name: 'curated', marketplace: 'other', version: '0.3.0', enabled: true });
    expect(warnings).toEqual(['Plugin curated-pkg@other: ignored skills path ../../outside outside the plugin folder']);
  });

  it('prefers the user-scope install when a plugin is installed in several scopes', async () => {
    const plugins = await writeRegistry({
      'toolkit@market': [
        { scope: 'project', projectPath: '/somewhere', installPath: join(PLUGINS, 'curated') },
        { scope: 'user', installPath: join(PLUGINS, 'toolkit') },
      ],
    });
    const { items } = await scan({ plugins });

    expect(new Set(items.map((item) => item.plugin?.name))).toEqual(new Set(['toolkit']));
  });

  it('records when the plugin was installed and last updated, from the registry', async () => {
    const plugins = await writeRegistry({
      'toolkit@market': install('toolkit', {
        installedAt: '2026-10-16T14:48:50.131Z',
        lastUpdated: '2026-11-02T09:00:00.000Z',
      }),
      'curated-pkg@other': install('curated', { installedAt: 'not a date', lastUpdated: 42 }),
    });
    const { byId } = await scan({ plugins });

    expect(byId.get('skill:plugin/toolkit:plugin-skill')?.plugin).toMatchObject({
      installedAt: '2026-10-16T14:48:50.131Z',
      lastUpdated: '2026-11-02T09:00:00.000Z',
    });
    // Missing or unparseable timestamps are left out.
    const curated = byId.get('skill:plugin/curated:listed')?.plugin;
    expect(curated).not.toHaveProperty('installedAt');
    expect(curated).not.toHaveProperty('lastUpdated');
  });

  it('falls back to the registry name when the plugin has no manifest', async () => {
    const plugins = await writeRegistry({ 'no-manifest@market': install('no-manifest') });
    const { items, warnings } = await scan({ plugins });

    expect(items.map((item) => item.id)).toEqual(['skill:plugin/no-manifest:bare']);
    expect(warnings).toEqual([]);
  });

  it('still lists items when the manifest is malformed, with a warning', async () => {
    const plugins = await writeRegistry({ 'broken-manifest@market': install('broken-manifest') });
    const { items, warnings } = await scan({ plugins });

    expect(items.map((item) => item.id)).toEqual(['skill:plugin/broken-manifest:still-here']);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Plugin broken-manifest@market: could not read .*plugin\.json/);
  });

  it('marks items from plugins switched off in settings as disabled', async () => {
    const plugins = await writeRegistry(
      { 'toolkit@market': install('toolkit'), 'no-manifest@market': install('no-manifest') },
      { 'toolkit@market': true, 'no-manifest@market': false },
    );
    const { byId } = await scan({ plugins });

    expect(byId.get('skill:plugin/no-manifest:bare')?.plugin?.enabled).toBe(false);
    expect(byId.get('skill:plugin/toolkit:plugin-skill')?.plugin?.enabled).toBe(true);
  });

  it('keeps one item and warns when two plugins share a name', async () => {
    const plugins = await writeRegistry({
      'no-manifest@market': install('no-manifest'),
      'no-manifest@mirror': install('no-manifest'),
    });
    const { items, warnings } = await scan({ plugins });

    expect(items.map((item) => [item.id, item.plugin?.marketplace])).toEqual([
      ['skill:plugin/no-manifest:bare', 'market'],
    ]);
    expect(warnings).toEqual([expect.stringMatching(/^Duplicate item ID skill:plugin\/no-manifest:bare/)]);
  });
});

describe('scanCatalog: plugin registry problems', () => {
  it('warns about a missing install path and keeps scanning the others', async () => {
    const plugins = await writeRegistry({
      'gone@market': install('does-not-exist'),
      'empty@market': [],
      'toolkit@market': install('toolkit'),
    });
    const { items, warnings } = await scan({ plugins });

    expect(items).toHaveLength(5);
    expect(warnings).toEqual([
      'Plugin empty@market: registry entry has no install path',
      `Plugin gone@market: install path ${join(PLUGINS, 'does-not-exist')} not found`,
    ]);
  });

  it('warns about a missing registry and still returns user items', async () => {
    const registryFile = join(tmp, 'nope.json');
    const { items, warnings } = await scan({ userDir: USER_DIR, plugins: { registryFile } });

    expect(items.length).toBeGreaterThan(0);
    expect(items.every((item) => item.scope === 'user')).toBe(true);
    expect(warnings).toEqual([`No installed-plugins registry at ${registryFile}; plugin items are not listed.`]);
  });

  it('warns about a registry that is not valid JSON', async () => {
    const registryFile = join(PLUGINS, 'malformed-registry.json');
    const { items, warnings } = await scan({ plugins: { registryFile } });

    expect(items).toEqual([]);
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toMatch(/^Could not read the installed-plugins registry .*malformed-registry\.json: /);
  });

  it('warns about a registry without a plugins object', async () => {
    const registryFile = join(tmp, 'installed_plugins.json');
    await writeFile(registryFile, JSON.stringify({ version: 2, plugins: ['toolkit'] }));
    const { items, warnings } = await scan({ plugins: { registryFile } });

    expect(items).toEqual([]);
    expect(warnings).toEqual([`Could not read the installed-plugins registry ${registryFile}: no "plugins" object`]);
  });

  it('accepts a v1 registry, where each plugin maps to a single install', async () => {
    const registryFile = join(tmp, 'installed_plugins.json');
    await writeFile(
      registryFile,
      JSON.stringify({ version: 1, plugins: { 'no-manifest@market': { installPath: join(PLUGINS, 'no-manifest') } } }),
    );
    const { items } = await scan({ plugins: { registryFile } });

    expect(items.map((item) => item.id)).toEqual(['skill:plugin/no-manifest:bare']);
  });

  it('warns about malformed settings and treats every plugin as enabled', async () => {
    const { registryFile } = await writeRegistry({ 'no-manifest@market': install('no-manifest') });
    const settingsFile = join(tmp, 'settings.json');
    await writeFile(settingsFile, '{ nope');
    const { items, warnings } = await scan({ plugins: { registryFile, settingsFile } });

    expect(items[0]?.plugin?.enabled).toBe(true);
    expect(warnings).toEqual([expect.stringMatching(/^Could not read .*settings\.json: .*treating every plugin as enabled\.$/)]);
  });
});

describe('scanCatalog: skills synced from claude.ai', () => {
  const syncedSkillsDir = join(PLUGINS, 'synced');

  it('lists manifest skills under the anthropic-skills namespace', async () => {
    const { items, byId } = await scan({ syncedSkillsDir });

    expect(items.map((item) => [item.id, item.invocationName])).toEqual([
      ['skill:plugin/anthropic-skills:no-description', 'anthropic-skills:no-description'],
      ['skill:plugin/anthropic-skills:pdf', 'anthropic-skills:pdf'],
      ['skill:plugin/anthropic-skills:shared', 'anthropic-skills:shared'],
    ]);
    expect(byId.get('skill:plugin/anthropic-skills:pdf')).toMatchObject({
      scope: 'plugin',
      description: 'Work with PDF files.',
      sourcePath: join(syncedSkillsDir, 'acct-new/pdf/SKILL.md'),
      plugin: { name: 'anthropic-skills', marketplace: 'claude.ai', enabled: true },
    });
  });

  it('falls back to the manifest description', async () => {
    const { byId } = await scan({ syncedSkillsDir });
    expect(byId.get('skill:plugin/anthropic-skills:no-description')?.description).toBe(
      'Manifest description stands in.',
    );
  });

  it('prefers the most recently synced account when a skill appears twice', async () => {
    const { byId } = await scan({ syncedSkillsDir });
    expect(byId.get('skill:plugin/anthropic-skills:shared')?.description).toBe('From the newer account.');
  });

  it('warns about a malformed manifest', async () => {
    const { warnings } = await scan({ syncedSkillsDir });
    expect(warnings).toEqual([expect.stringMatching(/^Could not read synced skills manifest .*broken-acct/)]);
  });

  it('is silent when there is no synced folder', async () => {
    expect(await scanCatalogWithWarnings({ syncedSkillsDir: join(tmp, 'nothing') })).toEqual({
      items: [],
      warnings: [],
    });
  });
});

describe('claudeConfigRoots', () => {
  it('points at the standard locations inside a config dir', () => {
    expect(claudeConfigRoots('/home/me/.claude')).toEqual({
      userDir: '/home/me/.claude',
      plugins: {
        registryFile: '/home/me/.claude/plugins/installed_plugins.json',
        settingsFile: '/home/me/.claude/settings.json',
      },
      syncedSkillsDir: '/home/me/.claude/skills/synced',
    });
  });
});
