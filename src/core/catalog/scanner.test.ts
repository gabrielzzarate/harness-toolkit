import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanCatalog } from './scanner.js';
import type { CatalogItem, ItemType } from './types.js';

const FIXTURE = resolve(import.meta.dirname, '../../../test/fixtures/claude-config');

async function scanFixture() {
  const items = await scanCatalog({ userDir: FIXTURE });
  return { items, byId: new Map(items.map((item) => [item.id, item])) };
}

function idsOfType(items: CatalogItem[], type: ItemType): string[] {
  return items.filter((item) => item.type === type).map((item) => item.id);
}

describe('scanCatalog: ordering', () => {
  it('sorts by type, then by name', async () => {
    const { items } = await scanFixture();
    const types = items.map((item) => item.type);

    expect(types).toEqual([...types].sort());
    expect(new Set(types)).toEqual(new Set(['agent', 'command', 'skill']));
  });
});

describe('scanCatalog: user skills', () => {
  it('returns a normalized item for a well-formed skill', async () => {
    const { byId } = await scanFixture();

    expect(byId.get('skill:user/normal-skill')).toEqual({
      id: 'skill:user/normal-skill',
      type: 'skill',
      scope: 'user',
      displayName: 'normal-skill',
      invocationName: 'normal-skill',
      description: 'A well-formed skill used by the scanner tests.',
      argumentHint: '[topic]',
      frontmatter: {
        name: 'normal-skill',
        description: 'A well-formed skill used by the scanner tests.',
        'argument-hint': '[topic]',
      },
      body: '# Normal skill\n\nDoes normal things.\n',
      sourcePath: join(FIXTURE, 'skills/normal-skill/SKILL.md'),
      warnings: [],
    });
  });

  it('only treats folders containing SKILL.md as skills', async () => {
    const { items } = await scanFixture();

    expect(idsOfType(items, 'skill')).toEqual([
      'skill:user/broken-frontmatter',
      'skill:user/folder-name',
      'skill:user/no-frontmatter',
      'skill:user/normal-skill',
      'skill:user/unclosed-frontmatter',
    ]);
  });

  it('keys the ID on the folder but invokes by the frontmatter name', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('skill:user/folder-name');

    expect(item?.displayName).toBe('frontmatter-name');
    expect(item?.invocationName).toBe('frontmatter-name');
  });

  it('falls back to the folder name and warns when frontmatter is missing', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('skill:user/no-frontmatter');

    expect(item?.displayName).toBe('no-frontmatter');
    expect(item?.invocationName).toBe('no-frontmatter');
    expect(item?.description).toBe('');
    expect(item?.frontmatter).toEqual({});
    expect(item?.body).toContain('This skill has no frontmatter block at all.');
    expect(item?.warnings).toEqual(['Missing frontmatter']);
  });

  it('falls back to the folder name and warns when the YAML is invalid', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('skill:user/broken-frontmatter');

    expect(item?.displayName).toBe('broken-frontmatter');
    expect(item?.frontmatter).toEqual({});
    expect(item?.body).toBe('Body survives even though the YAML is broken.\n');
    expect(item?.warnings).toHaveLength(1);
    expect(item?.warnings[0]).toMatch(/^Malformed frontmatter/);
  });

  it('warns when the frontmatter fence is never closed', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('skill:user/unclosed-frontmatter');

    expect(item?.displayName).toBe('unclosed-frontmatter');
    expect(item?.frontmatter).toEqual({});
    expect(item?.warnings).toEqual(['Malformed frontmatter: no closing --- fence']);
  });

  it('returns an empty list when the user dir has no skills folder', async () => {
    const items = await scanCatalog({ userDir: join(FIXTURE, 'does-not-exist') });
    expect(items).toEqual([]);
  });

  it('returns an empty list when given no roots', async () => {
    expect(await scanCatalog({})).toEqual([]);
  });

  describe('with symlinked skill folders', () => {
    let tmp: string;
    afterEach(() => rm(tmp, { recursive: true, force: true }));

    it('follows the symlink', async () => {
      tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-'));
      const real = join(tmp, 'elsewhere/linked');
      await mkdir(real, { recursive: true });
      await writeFile(join(real, 'SKILL.md'), '---\nname: linked\ndescription: Lives elsewhere.\n---\n');
      await mkdir(join(tmp, 'claude/skills'), { recursive: true });
      await symlink(real, join(tmp, 'claude/skills/linked'));

      const items = await scanCatalog({ userDir: join(tmp, 'claude') });

      expect(items.map((item) => [item.id, item.description])).toEqual([
        ['skill:user/linked', 'Lives elsewhere.'],
      ]);
    });
  });
});

describe('scanCatalog: user commands', () => {
  it('returns a normalized item for a well-formed command', async () => {
    const { byId } = await scanFixture();

    expect(byId.get('command:user/normal-command')).toEqual({
      id: 'command:user/normal-command',
      type: 'command',
      scope: 'user',
      displayName: 'normal-command',
      invocationName: 'normal-command',
      description: 'A well-formed command used by the scanner tests.',
      argumentHint: '[file] [mode]',
      frontmatter: {
        description: 'A well-formed command used by the scanner tests.',
        'argument-hint': '[file] [mode]',
        'allowed-tools': 'Bash(git status:*)',
      },
      body: 'Review $ARGUMENTS carefully.\n',
      sourcePath: join(FIXTURE, 'commands/normal-command.md'),
      warnings: [],
    });
  });

  it('finds .md files at any depth and skips dotfiles and other files', async () => {
    const { items } = await scanFixture();

    expect(idsOfType(items, 'command')).toEqual([
      'command:user/body-fallback',
      'command:user/broken-frontmatter',
      'command:user/frontend/component',
      'command:user/frontend/ui/button',
      'command:user/no-frontmatter',
      'command:user/normal-command',
    ]);
  });

  it('invokes nested commands by file name and keys the ID on the relative path', async () => {
    const { byId } = await scanFixture();

    const component = byId.get('command:user/frontend/component');
    expect(component?.invocationName).toBe('component');
    expect(component?.displayName).toBe('frontend/component');
    expect(component?.description).toBe('Scaffold a component.');
    expect(component?.sourcePath).toBe(join(FIXTURE, 'commands/frontend/component.md'));

    const button = byId.get('command:user/frontend/ui/button');
    expect(button?.invocationName).toBe('button');
    expect(button?.displayName).toBe('frontend/ui/button');
  });

  it('uses the first prose line as the description when frontmatter has none', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('command:user/body-fallback');

    expect(item?.description).toBe('First prose line becomes the description.');
    expect(item?.argumentHint).toBe('[pr-number]');
    expect(item?.warnings).toEqual([]);
  });

  it('treats missing frontmatter as valid, since commands may be plain markdown', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('command:user/no-frontmatter');

    expect(item?.invocationName).toBe('no-frontmatter');
    expect(item?.description).toBe('Describe the change in $ARGUMENTS.');
    expect(item?.argumentHint).toBeUndefined();
    expect(item?.frontmatter).toEqual({});
    expect(item?.warnings).toEqual([]);
  });

  it('falls back to the file name and warns when the YAML is invalid', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('command:user/broken-frontmatter');

    expect(item?.invocationName).toBe('broken-frontmatter');
    expect(item?.frontmatter).toEqual({});
    expect(item?.description).toBe('Body survives even though the YAML is broken.');
    expect(item?.warnings).toHaveLength(1);
    expect(item?.warnings[0]).toMatch(/^Malformed frontmatter/);
  });

  it('returns no commands when the user dir has no commands folder', async () => {
    const items = await scanCatalog({ userDir: join(FIXTURE, 'skills') });
    expect(idsOfType(items, 'command')).toEqual([]);
  });
});

describe('scanCatalog: user agents', () => {
  it('returns a normalized item for a well-formed agent', async () => {
    const { byId } = await scanFixture();

    expect(byId.get('agent:user/normal-agent')).toEqual({
      id: 'agent:user/normal-agent',
      type: 'agent',
      scope: 'user',
      displayName: 'normal-agent',
      invocationName: 'normal-agent',
      description: 'A well-formed agent used by the scanner tests.',
      argumentHint: undefined,
      frontmatter: {
        name: 'normal-agent',
        description: 'A well-formed agent used by the scanner tests.',
        tools: 'Read, Grep',
        model: 'sonnet',
      },
      body: 'You are a careful reviewer.\n',
      sourcePath: join(FIXTURE, 'agents/normal-agent.md'),
      warnings: [],
    });
  });

  it('only reads top-level .md files and skips dotfiles', async () => {
    const { items } = await scanFixture();

    expect(idsOfType(items, 'agent')).toEqual([
      'agent:user/broken-frontmatter',
      'agent:user/file-name',
      'agent:user/no-frontmatter',
      'agent:user/no-name',
      'agent:user/normal-agent',
    ]);
  });

  it('keys the ID on the file name but invokes by the frontmatter name', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('agent:user/file-name');

    expect(item?.displayName).toBe('frontmatter-agent');
    expect(item?.invocationName).toBe('frontmatter-agent');
  });

  it('falls back to the file name when frontmatter has no name', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('agent:user/no-name');

    expect(item?.invocationName).toBe('no-name');
    expect(item?.description).toBe('Frontmatter without a name field.');
    expect(item?.warnings).toEqual([]);
  });

  it('falls back to the file name and warns when frontmatter is missing', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('agent:user/no-frontmatter');

    expect(item?.invocationName).toBe('no-frontmatter');
    expect(item?.description).toBe('');
    expect(item?.frontmatter).toEqual({});
    expect(item?.warnings).toEqual(['Missing frontmatter']);
  });

  it('falls back to the file name and warns when the YAML is invalid', async () => {
    const { byId } = await scanFixture();
    const item = byId.get('agent:user/broken-frontmatter');

    expect(item?.invocationName).toBe('broken-frontmatter');
    expect(item?.frontmatter).toEqual({});
    expect(item?.body).toBe('Body survives.\n');
    expect(item?.warnings).toHaveLength(1);
    expect(item?.warnings[0]).toMatch(/^Malformed frontmatter/);
  });
});

describe('scanCatalog: symlinked commands and agents', () => {
  let tmp: string;
  afterEach(() => rm(tmp, { recursive: true, force: true }));

  it('follows symlinked command folders, command files, and agent files', async () => {
    tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-'));
    const elsewhere = join(tmp, 'elsewhere');
    await mkdir(join(elsewhere, 'ops'), { recursive: true });
    await writeFile(join(elsewhere, 'ops/deploy.md'), '---\ndescription: Ship it.\n---\n');
    await writeFile(join(elsewhere, 'review.md'), 'Review the diff.\n');
    await writeFile(join(elsewhere, 'helper.md'), '---\nname: helper\ndescription: Helps.\n---\n');

    const claude = join(tmp, 'claude');
    await mkdir(join(claude, 'commands'), { recursive: true });
    await mkdir(join(claude, 'agents'), { recursive: true });
    await symlink(join(elsewhere, 'ops'), join(claude, 'commands/ops'));
    await symlink(join(elsewhere, 'review.md'), join(claude, 'commands/review.md'));
    await symlink(join(elsewhere, 'helper.md'), join(claude, 'agents/helper.md'));
    // A symlink loop back to commands/ must not hang the scan.
    await symlink(join(claude, 'commands'), join(claude, 'commands/loop'));

    const items = await scanCatalog({ userDir: claude });

    expect(items.map((item) => [item.id, item.invocationName, item.description])).toEqual([
      ['agent:user/helper', 'helper', 'Helps.'],
      ['command:user/ops/deploy', 'deploy', 'Ship it.'],
      ['command:user/review', 'review', 'Review the diff.'],
    ]);
  });
});
