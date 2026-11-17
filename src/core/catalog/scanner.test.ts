import { mkdtemp, mkdir, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanCatalog } from './scanner.js';

const FIXTURE = resolve(import.meta.dirname, '../../../test/fixtures/claude-config');

async function scanFixture() {
  const items = await scanCatalog({ userDir: FIXTURE });
  return { items, byId: new Map(items.map((item) => [item.id, item])) };
}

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

    expect(items.map((item) => item.id)).toEqual([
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
