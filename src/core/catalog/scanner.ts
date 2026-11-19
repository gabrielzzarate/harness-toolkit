import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, join } from 'node:path';
import { parseFrontmatter, stringField } from './frontmatter.js';
import type { CatalogItem } from './types.js';

/**
 * The directories the scanner is allowed to read. It never looks outside them.
 * Later slices add plugin install paths and project directories.
 */
export interface ScanRoots {
  /** The user-level Claude config dir, usually `~/.claude`. */
  userDir?: string;
}

/** Scans every root and returns the catalog, sorted by type then name. */
export async function scanCatalog(roots: ScanRoots): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];
  if (roots.userDir) {
    const [skills, commands, agents] = await Promise.all([
      scanSkills(join(roots.userDir, 'skills')),
      scanCommands(join(roots.userDir, 'commands')),
      scanAgents(join(roots.userDir, 'agents')),
    ]);
    items.push(...skills, ...commands, ...agents);
  }
  return items.sort(
    (a, b) =>
      a.type.localeCompare(b.type) ||
      a.displayName.localeCompare(b.displayName) ||
      a.id.localeCompare(b.id),
  );
}

const SKILL_FILE = 'SKILL.md';
const MARKDOWN = /\.md$/i;

/**
 * A skill is a folder containing SKILL.md. Folders may be symlinks.
 * Folders without SKILL.md and loose files are ignored.
 */
async function scanSkills(skillsDir: string): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];

  for (const entry of await listDir(skillsDir)) {
    if (entry.startsWith('.')) continue;
    const skillFile = join(skillsDir, entry, SKILL_FILE);
    if ((await kindOf(skillFile)) !== 'file') continue;

    const { frontmatter, body, warnings } = parseFrontmatter(await readFile(skillFile, 'utf8'));
    const name = stringField(frontmatter, 'name') ?? entry;

    items.push({
      id: `skill:user/${entry}`,
      type: 'skill',
      scope: 'user',
      displayName: name,
      invocationName: name,
      description: stringField(frontmatter, 'description') ?? '',
      argumentHint: stringField(frontmatter, 'argument-hint'),
      frontmatter,
      body,
      sourcePath: skillFile,
      warnings,
    });
  }
  return items;
}

/**
 * A command is any `.md` file under commands/, at any depth. Claude Code
 * invokes it by its file name; subfolders only namespace it (shown as
 * `(user:frontend)`), so the ID keys on the relative path to stay unique and
 * the display name shows that path.
 *
 * Frontmatter is optional for commands, so a missing block is not a warning.
 * Without a `description`, the first line of prose stands in, as in Claude Code.
 */
async function scanCommands(commandsDir: string): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];

  for (const { path, segments } of await walkMarkdown(commandsDir)) {
    const relative = segments.join('/').replace(MARKDOWN, '');
    const parsed = parseFrontmatter(await readFile(path, 'utf8'));
    const { frontmatter, body } = parsed;
    const warnings = parsed.warnings.filter((w) => w !== 'Missing frontmatter');

    items.push({
      id: `command:user/${relative}`,
      type: 'command',
      scope: 'user',
      displayName: relative,
      invocationName: basename(relative),
      description: stringField(frontmatter, 'description') ?? firstProseLine(body),
      argumentHint: stringField(frontmatter, 'argument-hint'),
      frontmatter,
      body,
      sourcePath: path,
      warnings,
    });
  }
  return items;
}

/**
 * An agent is a `.md` file directly in agents/. The ID keys on the file name;
 * Claude Code addresses it by its frontmatter `name`.
 */
async function scanAgents(agentsDir: string): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];

  for (const entry of await listDir(agentsDir)) {
    if (entry.startsWith('.') || !MARKDOWN.test(entry)) continue;
    const agentFile = join(agentsDir, entry);
    if ((await kindOf(agentFile)) !== 'file') continue;

    const { frontmatter, body, warnings } = parseFrontmatter(await readFile(agentFile, 'utf8'));
    const fileName = entry.replace(MARKDOWN, '');
    const name = stringField(frontmatter, 'name') ?? fileName;

    items.push({
      id: `agent:user/${fileName}`,
      type: 'agent',
      scope: 'user',
      displayName: name,
      invocationName: name,
      description: stringField(frontmatter, 'description') ?? '',
      argumentHint: stringField(frontmatter, 'argument-hint'),
      frontmatter,
      body,
      sourcePath: agentFile,
      warnings,
    });
  }
  return items;
}

/** The first line of body text that isn't blank or a heading. */
function firstProseLine(body: string): string {
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (trimmed !== '' && !trimmed.startsWith('#')) return trimmed;
  }
  return '';
}

interface MarkdownFile {
  path: string;
  /** Path below the walked root, one entry per folder plus the file name. */
  segments: string[];
}

/**
 * Finds every `.md` file below `root`, following symlinks and skipping
 * dotfiles. Each real directory is visited once, so symlink loops terminate.
 */
async function walkMarkdown(root: string): Promise<MarkdownFile[]> {
  const files: MarkdownFile[] = [];
  const visited = new Set<string>();

  async function walk(dir: string, segments: string[]): Promise<void> {
    const real = await realpath(dir).catch(() => undefined);
    if (!real || visited.has(real)) return;
    visited.add(real);

    for (const entry of (await listDir(dir)).sort()) {
      if (entry.startsWith('.')) continue;
      const path = join(dir, entry);
      const kind = await kindOf(path);
      if (kind === 'dir') await walk(path, [...segments, entry]);
      else if (kind === 'file' && MARKDOWN.test(entry)) files.push({ path, segments: [...segments, entry] });
    }
  }

  await walk(root, []);
  return files;
}

/** Lists a directory, treating a missing or unreadable dir as empty. */
async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

/** Whether a path is a file or directory, following symlinks. */
async function kindOf(path: string): Promise<'file' | 'dir' | undefined> {
  try {
    const stats = await stat(path);
    if (stats.isFile()) return 'file';
    if (stats.isDirectory()) return 'dir';
  } catch {
    // Missing, unreadable, or a dangling symlink.
  }
  return undefined;
}
