import { chmod, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { scanCatalogWithWarnings } from './scanner.js';
import { triggerSyntax } from './trigger.js';

const FIXTURES = resolve(import.meta.dirname, '../../../test/fixtures');
const USER_DIR = join(FIXTURES, 'claude-config');
const PROJECTS = join(FIXTURES, 'projects');
const ALPHA = join(PROJECTS, 'alpha');
const BETA = join(PROJECTS, 'beta');

async function scan(projectDirs: string[], userDir?: string) {
  const { items, warnings } = await scanCatalogWithWarnings({ userDir, projectDirs });
  return { items, warnings, byId: new Map(items.map((item) => [item.id, item])) };
}

describe('scanCatalog: project items', () => {
  it("scans a project's .claude folder and keys IDs on the project path", async () => {
    const { items, warnings } = await scan([ALPHA]);

    expect(warnings).toEqual([]);
    expect(items.map((item) => [item.id, item.invocationName])).toEqual([
      [`agent:project/${ALPHA}/helper`, 'helper'],
      [`command:project/${ALPHA}/db/migrate`, 'migrate'],
      [`command:project/${ALPHA}/deploy`, 'deploy'],
      [`skill:project/${ALPHA}/normal-skill`, 'normal-skill'],
      [`skill:project/${ALPHA}/release`, 'release'],
    ]);
  });

  it('returns a normalized item tagged with the project', async () => {
    const { byId } = await scan([ALPHA]);

    expect(byId.get(`command:project/${ALPHA}/deploy`)).toEqual({
      id: `command:project/${ALPHA}/deploy`,
      type: 'command',
      scope: 'project',
      displayName: 'deploy',
      invocationName: 'deploy',
      description: 'Deploy alpha.',
      argumentHint: '[env]',
      frontmatter: { description: 'Deploy alpha.', 'argument-hint': '[env]' },
      body: 'Deploy it.\n',
      sourcePath: join(ALPHA, '.claude/commands/deploy.md'),
      warnings: [],
      project: { path: ALPHA, name: 'alpha' },
    });
    expect(triggerSyntax(byId.get(`command:project/${ALPHA}/deploy`)!)).toBe('/deploy');
  });

  it('lists same-named items from different projects separately', async () => {
    const { items } = await scan([ALPHA, BETA]);

    expect(
      items.filter((item) => item.displayName === 'deploy').map((item) => [item.id, item.project?.name]),
    ).toEqual([
      [`command:project/${ALPHA}/deploy`, 'alpha'],
      [`command:project/${BETA}/deploy`, 'beta'],
    ]);
  });

  it('lists a project item alongside the same-named user item', async () => {
    const { items } = await scan([ALPHA], USER_DIR);

    expect(
      items.filter((item) => item.displayName === 'normal-skill').map((item) => [item.id, item.scope]),
    ).toEqual([
      [`skill:project/${ALPHA}/normal-skill`, 'project'],
      ['skill:user/normal-skill', 'user'],
    ]);
  });

  it('silently skips projects without a .claude folder or missing from disk', async () => {
    const { items, warnings } = await scan([join(PROJECTS, 'gamma'), join(PROJECTS, 'deleted'), BETA]);

    expect(items.map((item) => item.id)).toEqual([`command:project/${BETA}/deploy`]);
    expect(warnings).toEqual([]);
  });

  it('scans a project listed twice only once', async () => {
    const { items } = await scan([BETA, `${BETA}/`]);
    expect(items).toHaveLength(1);
  });

  describe('with an unreadable file', () => {
    let tmp: string;
    afterEach(async () => {
      await chmod(join(tmp, 'proj/.claude/skills/locked/SKILL.md'), 0o644).catch(() => {});
      await rm(tmp, { recursive: true, force: true });
    });

    it('lists the item with a warning instead of failing the scan', async () => {
      tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-locked-'));
      const project = join(tmp, 'proj');
      await mkdir(join(project, '.claude/skills/locked'), { recursive: true });
      await writeFile(join(project, '.claude/skills/locked/SKILL.md'), '---\nname: locked\n---\n');
      await chmod(join(project, '.claude/skills/locked/SKILL.md'), 0o000);

      const { items } = await scan([project, BETA]);

      expect(items.map((item) => [item.id, item.warnings])).toEqual([
        [`command:project/${BETA}/deploy`, []],
        [`skill:project/${project}/locked`, ['Could not read file: EACCES']],
      ]);
    });
  });

  describe('when a project is the home folder', () => {
    let tmp: string;
    afterEach(() => rm(tmp, { recursive: true, force: true }));

    it("skips it, since its .claude is the user dir and those are user items", async () => {
      tmp = await mkdtemp(join(tmpdir(), 'harness-toolkit-home-'));
      const home = join(tmp, 'home');
      await mkdir(join(home, '.claude/commands'), { recursive: true });
      await writeFile(join(home, '.claude/commands/mine.md'), 'Mine.\n');
      // The user dir is reached through a symlink, as with CLAUDE_CONFIG_DIR.
      await symlink(join(home, '.claude'), join(tmp, 'config'));

      const { items } = await scan([home], join(tmp, 'config'));

      expect(items.map((item) => item.id)).toEqual(['command:user/mine']);
    });
  });
});
