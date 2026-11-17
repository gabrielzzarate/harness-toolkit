import { readdir, readFile, stat } from 'node:fs/promises';
import { join } from 'node:path';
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
    items.push(...(await scanSkills(join(roots.userDir, 'skills'))));
  }
  return items.sort(
    (a, b) => a.type.localeCompare(b.type) || a.displayName.localeCompare(b.displayName),
  );
}

const SKILL_FILE = 'SKILL.md';

/**
 * A skill is a folder containing SKILL.md. Folders may be symlinks.
 * Folders without SKILL.md and loose files are ignored.
 */
async function scanSkills(skillsDir: string): Promise<CatalogItem[]> {
  const entries = await listDir(skillsDir);
  const items: CatalogItem[] = [];

  for (const entry of entries) {
    if (entry.startsWith('.')) continue;
    const skillFile = join(skillsDir, entry, SKILL_FILE);
    if (!(await isFile(skillFile))) continue;

    const source = await readFile(skillFile, 'utf8');
    const { frontmatter, body, warnings } = parseFrontmatter(source);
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

/** Lists a directory, treating a missing or unreadable dir as empty. */
async function listDir(dir: string): Promise<string[]> {
  try {
    return await readdir(dir);
  } catch {
    return [];
  }
}

/** True if the path is a file, following symlinks. */
async function isFile(path: string): Promise<boolean> {
  try {
    return (await stat(path)).isFile();
  } catch {
    return false;
  }
}
