import { readFile, realpath } from 'node:fs/promises';
import { dirname, isAbsolute, join, relative } from 'node:path';
import type { CatalogItem } from '../core/catalog/types.js';
import type { WatchTarget } from './path-watcher.js';

/**
 * What to watch in a Claude config dir (`~/.claude` or `$CLAUDE_CONFIG_DIR`)
 * so user-level changes reach the catalog. Only these paths are watched, never
 * the whole dir: it also holds very busy files (transcripts in `projects/`,
 * `history.jsonl`, `todos/`, shell snapshots, telemetry) that never affect
 * the catalog.
 *
 * - `skills/` (including `skills/synced/`) and `commands/`, recursively;
 *   `agents/` (only its top level is scanned).
 * - `settings.json` (for `enabledPlugins`).
 * - `plugins/installed_plugins.json`, `plugins/known_marketplaces.json`, and
 *   the `plugins/marketplaces/` clones, recursively (minus `.git/`).
 * - Each installed plugin's install path (from the registry), recursively.
 * - Symlinks: skills and commands are often symlinks to folders elsewhere,
 *   and a recursive watch doesn't follow them. The folder that really holds
 *   each user-level item's file is watched too (not recursively), so editing a
 *   symlinked SKILL.md is picked up. Changes to the symlinks themselves are
 *   seen by the `skills/` watch.
 *
 * Project folders are not watched (PRD): they're rescanned on refresh and
 * window focus.
 */
export async function claudeWatchTargets(claudeDir: string, items: CatalogItem[]): Promise<WatchTarget[]> {
  const plugins = join(claudeDir, 'plugins');
  const recursiveDirs = [
    join(claudeDir, 'skills'),
    join(claudeDir, 'commands'),
    join(plugins, 'marketplaces'),
    ...(await installPaths(join(plugins, 'installed_plugins.json'))),
  ];
  const targets: WatchTarget[] = [
    ...recursiveDirs.map((path) => ({ path, recursive: true })),
    { path: join(claudeDir, 'agents') },
    { path: join(claudeDir, 'settings.json') },
    { path: join(plugins, 'installed_plugins.json') },
    { path: join(plugins, 'known_marketplaces.json') },
  ];

  // Real locations of the recursively watched folders, to tell which item
  // files live outside them (behind a symlink).
  const covered = (await Promise.all(recursiveDirs.map((dir) => realpath(dir).catch(() => undefined)))).filter(
    (dir): dir is string => dir !== undefined,
  );
  const outside = new Set<string>();
  await Promise.all(
    items
      .filter((item) => item.scope !== 'project')
      .map(async (item) => {
        const real = await realpath(item.sourcePath).catch(() => undefined);
        if (real && !covered.some((dir) => isInside(dir, real))) outside.add(dirname(real));
      }),
  );
  for (const dir of [...outside].sort()) targets.push({ path: dir });
  return targets;
}

/** Every install path listed in the installed-plugins registry (v1 or v2). Missing or bad registry: none. */
async function installPaths(registryFile: string): Promise<string[]> {
  let registry: unknown;
  try {
    registry = JSON.parse(await readFile(registryFile, 'utf8'));
  } catch {
    return [];
  }
  const plugins = isRecord(registry) && isRecord(registry.plugins) ? registry.plugins : {};
  const paths = new Set<string>();
  for (const installs of Object.values(plugins)) {
    for (const install of Array.isArray(installs) ? installs : [installs]) {
      if (isRecord(install) && typeof install.installPath === 'string' && isAbsolute(install.installPath)) {
        paths.add(install.installPath);
      }
    }
  }
  return [...paths].sort();
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
}
