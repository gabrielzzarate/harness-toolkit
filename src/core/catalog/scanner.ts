import { readdir, readFile, realpath, stat } from 'node:fs/promises';
import { basename, isAbsolute, join, relative, resolve } from 'node:path';
import { parseFrontmatter, stringField, type ParsedMarkdown } from './frontmatter.js';
import type { CatalogItem, ItemScope, ItemType, PluginOrigin, ProjectOrigin, TeamOrigin } from './types.js';

/**
 * The directories and files the scanner is allowed to read. It never looks
 * outside them; plugin install paths count as roots because the registry
 * lists them.
 */
export interface ScanRoots {
  /** The user-level Claude config dir, usually `~/.claude`. */
  userDir?: string;
  /** Installed plugins, found through Claude Code's registry. */
  plugins?: PluginRoots;
  /**
   * Skills synced from claude.ai, usually `~/.claude/skills/synced`. Each
   * account folder holds a `manifest.json` and one folder per skill. Claude
   * Code exposes them as the `anthropic-skills` plugin.
   */
  syncedSkillsDir?: string;
  /**
   * Project folders (not their `.claude/`). Each project's
   * `.claude/{skills,commands,agents}` is scanned; missing folders yield
   * nothing. A project whose `.claude/` is the user dir (your home folder)
   * is skipped, since those items are already listed as user items.
   */
  projectDirs?: string[];
}

export interface PluginRoots {
  /** `installed_plugins.json`, usually `~/.claude/plugins/installed_plugins.json`. */
  registryFile: string;
  /** Claude Code's `settings.json`, read only for `enabledPlugins`. */
  settingsFile?: string;
}

/** A scan's items plus problems with whole sources (a bad registry, a missing install path). */
export interface CatalogScan {
  items: CatalogItem[];
  warnings: string[];
}

/** The standard roots inside a Claude config dir (`~/.claude` or `$CLAUDE_CONFIG_DIR`). */
export function claudeConfigRoots(claudeDir: string): ScanRoots {
  return {
    userDir: claudeDir,
    plugins: {
      registryFile: join(claudeDir, 'plugins', 'installed_plugins.json'),
      settingsFile: join(claudeDir, 'settings.json'),
    },
    syncedSkillsDir: join(claudeDir, 'skills', 'synced'),
  };
}

/** Scans every root and returns the catalog, sorted by type then name. */
export async function scanCatalog(roots: ScanRoots): Promise<CatalogItem[]> {
  return (await scanCatalogWithWarnings(roots)).items;
}

/**
 * Like `scanCatalog`, but also reports source-level problems. Never throws on
 * bad input: a missing or malformed registry, manifest, or install path
 * becomes a warning and the rest of the scan carries on.
 */
export async function scanCatalogWithWarnings(roots: ScanRoots): Promise<CatalogScan> {
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);

  const groups = await Promise.all([
    roots.userDir ? scanConfigDir(roots.userDir, USER_ORIGIN) : [],
    roots.plugins ? scanPlugins(roots.plugins, warn) : [],
    roots.syncedSkillsDir ? scanSyncedSkills(roots.syncedSkillsDir, warn) : [],
    roots.projectDirs ? scanProjects(roots.projectDirs, roots.userDir) : [],
  ]);

  // IDs must be unique: favorites and usage key on them. Two plugins with the
  // same name, or a manifest listing a skill twice, would otherwise collide.
  const seen = new Map<string, CatalogItem>();
  for (const item of groups.flat()) {
    const first = seen.get(item.id);
    if (first) warn(`Duplicate item ID ${item.id}: kept ${first.sourcePath}, skipped ${item.sourcePath}`);
    else seen.set(item.id, item);
  }

  const items = [...seen.values()].sort(compareItems);
  return { items, warnings };
}

/** The catalog's order: by type, then display name, then ID. */
export function compareItems(a: CatalogItem, b: CatalogItem): number {
  return a.type.localeCompare(b.type) || a.displayName.localeCompare(b.displayName) || a.id.localeCompare(b.id);
}

/** Where a batch of items comes from, and how that shapes their IDs and names. */
export interface Origin {
  scope: ItemScope;
  /** Goes between `type:` and the item's key, e.g. `user/` or `plugin/vercel:`. */
  idPrefix: string;
  /** Prepended to the invocation name, e.g. `vercel:`. Empty for user items. */
  namespace: string;
  plugin?: PluginOrigin;
  project?: ProjectOrigin;
  team?: TeamOrigin;
}

const USER_ORIGIN: Origin = { scope: 'user', idPrefix: 'user/', namespace: '' };

function pluginOrigin(plugin: PluginOrigin): Origin {
  return { scope: 'plugin', idPrefix: `plugin/${plugin.name}:`, namespace: `${plugin.name}:`, plugin };
}

/** Scans the standard `skills/`, `commands/`, and `agents/` folders of a config dir. */
async function scanConfigDir(dir: string, origin: Origin): Promise<CatalogItem[]> {
  const [skills, commands, agents] = await Promise.all([
    scanSkillsDir(join(dir, 'skills'), origin),
    scanCommandsDir(join(dir, 'commands'), origin),
    scanAgentsDir(join(dir, 'agents'), origin),
  ]);
  return [...skills, ...commands, ...agents];
}

function makeItem(
  type: ItemType,
  origin: Origin,
  key: string,
  name: string,
  parsed: ParsedMarkdown,
  sourcePath: string,
  description: string,
): CatalogItem {
  return {
    id: `${type}:${origin.idPrefix}${key}`,
    type,
    scope: origin.scope,
    displayName: name,
    invocationName: `${origin.namespace}${name}`,
    description,
    argumentHint: stringField(parsed.frontmatter, 'argument-hint'),
    frontmatter: parsed.frontmatter,
    body: parsed.body,
    sourcePath,
    warnings: parsed.warnings,
    ...(origin.plugin && { plugin: origin.plugin }),
    ...(origin.project && { project: origin.project }),
    ...(origin.team && { team: origin.team }),
  };
}

// ---- Skills, commands, agents -------------------------------------------

const SKILL_FILE = 'SKILL.md';
const MARKDOWN = /\.md$/i;

/**
 * A skill is a folder containing SKILL.md. Folders may be symlinks.
 * Folders without SKILL.md and loose files are ignored.
 */
async function scanSkillsDir(skillsDir: string, origin: Origin): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];
  for (const entry of await listDir(skillsDir)) {
    if (entry.startsWith('.')) continue;
    const item = await scanSkillFolder(join(skillsDir, entry), entry, origin);
    if (item) items.push(item);
  }
  return items;
}

/**
 * Reads one skill folder. The ID keys on the folder name; Claude Code invokes
 * the skill by its frontmatter `name`.
 */
async function scanSkillFolder(
  folder: string,
  key: string,
  origin: Origin,
  fallbackDescription = '',
): Promise<CatalogItem | undefined> {
  const skillFile = join(folder, SKILL_FILE);
  if ((await kindOf(skillFile)) !== 'file') return undefined;
  const parsed = await readMarkdown(skillFile);
  const name = stringField(parsed.frontmatter, 'name') ?? key;
  const description = stringField(parsed.frontmatter, 'description') ?? fallbackDescription;
  return makeItem('skill', origin, key, name, parsed, skillFile, description);
}

/**
 * A command is any `.md` file under commands/, at any depth. Claude Code
 * invokes it by its file name; subfolders only namespace it (shown as
 * `(user:frontend)`), so the ID keys on the relative path to stay unique and
 * the display name shows that path.
 */
async function scanCommandsDir(commandsDir: string, origin: Origin): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];
  for (const { path, segments } of await walkMarkdown(commandsDir)) {
    items.push(await scanCommandFile(path, segments.join('/').replace(MARKDOWN, ''), origin));
  }
  return items;
}

/**
 * Frontmatter is optional for commands, so a missing block is not a warning.
 * Without a `description`, the first line of prose stands in, as in Claude Code.
 */
async function scanCommandFile(path: string, relativeName: string, origin: Origin): Promise<CatalogItem> {
  const parsed = await readMarkdown(path);
  parsed.warnings = parsed.warnings.filter((w) => w !== 'Missing frontmatter');
  const description = stringField(parsed.frontmatter, 'description') ?? firstProseLine(parsed.body);
  const item = makeItem('command', origin, relativeName, basename(relativeName), parsed, path, description);
  // Show the folder path, e.g. `frontend/component`, so nested commands are distinguishable.
  return { ...item, displayName: relativeName };
}

/** An agent is a `.md` file directly in agents/. */
async function scanAgentsDir(agentsDir: string, origin: Origin): Promise<CatalogItem[]> {
  const items: CatalogItem[] = [];
  for (const entry of await listDir(agentsDir)) {
    if (entry.startsWith('.') || !MARKDOWN.test(entry)) continue;
    const agentFile = join(agentsDir, entry);
    if ((await kindOf(agentFile)) !== 'file') continue;
    items.push(await scanAgentFile(agentFile, origin));
  }
  return items;
}

/** The ID keys on the file name; Claude Code addresses the agent by its frontmatter `name`. */
async function scanAgentFile(agentFile: string, origin: Origin): Promise<CatalogItem> {
  const parsed = await readMarkdown(agentFile);
  const fileName = basename(agentFile).replace(MARKDOWN, '');
  const name = stringField(parsed.frontmatter, 'name') ?? fileName;
  const description = stringField(parsed.frontmatter, 'description') ?? '';
  return makeItem('agent', origin, fileName, name, parsed, agentFile, description);
}

/**
 * Reads and parses a markdown file. A file that exists but can't be read
 * (permissions, a cloud-synced file not on disk) still becomes an item, with
 * a warning, so one bad file can't fail the whole scan.
 */
async function readMarkdown(path: string): Promise<ParsedMarkdown> {
  try {
    return parseFrontmatter(await readFile(path, 'utf8'));
  } catch (err) {
    const reason = (err as NodeJS.ErrnoException).code ?? (err instanceof Error ? err.message : String(err));
    return { frontmatter: {}, body: '', warnings: [`Could not read file: ${reason}`] };
  }
}

/** The first line of body text that isn't blank or a heading. */
function firstProseLine(body: string): string {
  for (const line of body.split('\n')) {
    const trimmed = line.trim();
    if (trimmed !== '' && !trimmed.startsWith('#')) return trimmed;
  }
  return '';
}

// ---- Plugins --------------------------------------------------------------

export type Warn = (message: string) => void;

/**
 * Reads the installed-plugins registry and scans each plugin's install path.
 *
 * A plugin's namespace is the `name` in its `.claude-plugin/plugin.json`,
 * falling back to the registry key (`<name>@<marketplace>`). The manifest may
 * list `skills`, `commands`, and `agents` paths; when it does, those replace
 * the default folders for that component, so templates, drafts, and
 * deprecated folders a plugin ships but doesn't register stay out.
 *
 * Plugins switched off in `enabledPlugins` are still listed, marked
 * `enabled: false`, so toggling a plugin doesn't turn favorites into ghosts.
 */
async function scanPlugins(roots: PluginRoots, warn: Warn): Promise<CatalogItem[]> {
  const registry = await readJson(roots.registryFile);
  if (registry.status === 'missing') {
    warn(`No installed-plugins registry at ${roots.registryFile}; plugin items are not listed.`);
    return [];
  }
  if (registry.status === 'malformed') {
    warn(`Could not read the installed-plugins registry ${roots.registryFile}: ${registry.reason}`);
    return [];
  }
  const plugins = isRecord(registry.value) ? registry.value.plugins : undefined;
  if (!isRecord(plugins)) {
    warn(`Could not read the installed-plugins registry ${roots.registryFile}: no "plugins" object`);
    return [];
  }

  const enabled = roots.settingsFile ? await readEnabledPlugins(roots.settingsFile, warn) : {};
  const keys = Object.keys(plugins).sort();
  const groups = await Promise.all(
    keys.map((key) => scanPlugin(key, plugins[key], enabled[key] !== false, warn)),
  );
  return groups.flat();
}

async function scanPlugin(key: string, installs: unknown, enabled: boolean, warn: Warn): Promise<CatalogItem[]> {
  const install = pickInstall(installs);
  const installPath = install && typeof install.installPath === 'string' ? install.installPath : undefined;
  if (!install || !installPath) {
    warn(`Plugin ${key}: registry entry has no install path`);
    return [];
  }
  if ((await kindOf(installPath)) !== 'dir') {
    warn(`Plugin ${key}: install path ${installPath} not found`);
    return [];
  }

  const manifest = await readPluginManifest(installPath, key, warn);
  const at = key.lastIndexOf('@');
  const registryName = at > 0 ? key.slice(0, at) : key;
  const marketplace = at > 0 ? key.slice(at + 1) : '';
  const name = nonEmptyString(manifest.name) ?? registryName;
  const version = nonEmptyString(install.version) ?? nonEmptyString(manifest.version);
  const installedAt = isoTimestamp(install.installedAt);
  const lastUpdated = isoTimestamp(install.lastUpdated);
  const origin = pluginOrigin({
    name,
    marketplace,
    ...(version && { version }),
    enabled,
    ...(installedAt && { installedAt }),
    ...(lastUpdated && { lastUpdated }),
  });
  return scanPluginDir(installPath, manifest, origin, key, warn);
}

/** A registry timestamp as ISO 8601, or undefined when it's missing or not a date. */
function isoTimestamp(value: unknown): string | undefined {
  if (typeof value !== 'string' || !value) return undefined;
  const time = Date.parse(value);
  return Number.isNaN(time) ? undefined : new Date(time).toISOString();
}

/**
 * Reads a plugin folder's `.claude-plugin/plugin.json`. A missing manifest is
 * `{}` (it's optional); a malformed one is `{}` plus a warning naming `label`.
 */
export async function readPluginManifest(dir: string, label: string, warn: Warn): Promise<Record<string, unknown>> {
  const manifestFile = join(dir, '.claude-plugin', 'plugin.json');
  const manifestJson = await readJson(manifestFile);
  if (manifestJson.status === 'malformed') warn(`Plugin ${label}: could not read ${manifestFile}: ${manifestJson.reason}`);
  return manifestJson.status === 'ok' && isRecord(manifestJson.value) ? manifestJson.value : {};
}

/**
 * Scans one plugin folder's skills, commands, and agents, giving each item
 * `origin`. The manifest's `skills`, `commands`, and `agents` paths replace
 * the default folders when present, and must stay inside `dir`. `label`
 * names the plugin in warnings. Shared by the installed-plugin scan and the
 * Marketplace Reader, which reads plugins from a marketplace's local copy.
 */
export async function scanPluginDir(
  dir: string,
  manifest: Record<string, unknown>,
  origin: Origin,
  label: string,
  warn: Warn,
): Promise<CatalogItem[]> {
  const paths = (field: string) => componentPaths(label, dir, manifest[field], field, warn);
  const [skills, commands, agents] = await Promise.all([
    scanEach(paths('skills'), async (path) => {
      const single = await scanSkillFolder(path, basename(path), origin);
      return single ? [single] : scanSkillsDir(path, origin);
    }),
    scanEach(paths('commands'), async (path) => {
      const kind = await kindOf(path);
      if (kind === 'dir') return scanCommandsDir(path, origin);
      if (kind === 'file' && MARKDOWN.test(path)) {
        return [await scanCommandFile(path, basename(path).replace(MARKDOWN, ''), origin)];
      }
      return [];
    }),
    scanEach(paths('agents'), async (path) => {
      const kind = await kindOf(path);
      if (kind === 'dir') return scanAgentsDir(path, origin);
      if (kind === 'file' && MARKDOWN.test(path)) return [await scanAgentFile(path, origin)];
      return [];
    }),
  ]);
  return [...skills, ...commands, ...agents];
}

/**
 * Registry v2 maps each key to a list of installs (one per scope); v1 mapped
 * it to a single install. Prefers the user-scope install.
 */
function pickInstall(installs: unknown): Record<string, unknown> | undefined {
  const list = (Array.isArray(installs) ? installs : [installs]).filter(isRecord);
  return list.find((install) => install.scope === 'user') ?? list[0];
}

/**
 * The paths a plugin declares for one component, resolved inside its install
 * path. Defaults to the conventional folder. Paths that escape the install
 * path are skipped with a warning, so a manifest can't point the scanner
 * outside its roots.
 */
function componentPaths(key: string, installPath: string, declared: unknown, folder: string, warn: Warn): string[] {
  const raw = typeof declared === 'string' ? [declared] : Array.isArray(declared) ? declared : [`./${folder}`];
  const paths: string[] = [];
  for (const entry of raw) {
    if (typeof entry !== 'string') continue;
    const path = resolve(installPath, entry);
    if (isInside(installPath, path)) paths.push(path);
    else warn(`Plugin ${key}: ignored ${folder} path ${entry} outside the plugin folder`);
  }
  return paths;
}

async function scanEach(paths: string[], scan: (path: string) => Promise<CatalogItem[]>): Promise<CatalogItem[]> {
  return (await Promise.all(paths.map(scan))).flat();
}

/** `enabledPlugins` from settings.json. A missing file means nothing is switched off. */
async function readEnabledPlugins(settingsFile: string, warn: Warn): Promise<Record<string, unknown>> {
  const settings = await readJson(settingsFile);
  if (settings.status === 'malformed') {
    warn(`Could not read ${settingsFile}: ${settings.reason}; treating every plugin as enabled.`);
  }
  if (settings.status !== 'ok' || !isRecord(settings.value)) return {};
  return isRecord(settings.value.enabledPlugins) ? settings.value.enabledPlugins : {};
}

// ---- Projects ---------------------------------------------------------------

/**
 * Project items get IDs like `skill:project/<project-path>/<name>` and are
 * invoked by their plain name, as Claude Code does inside that project.
 */
async function scanProjects(projectDirs: string[], userDir: string | undefined): Promise<CatalogItem[]> {
  const userReal = userDir ? await realpath(userDir).catch(() => resolve(userDir)) : undefined;
  const unique = [...new Set(projectDirs.map((dir) => resolve(dir)))];

  const groups = await Promise.all(
    unique.map(async (path) => {
      const configDir = join(path, '.claude');
      const real = await realpath(configDir).catch(() => undefined);
      if (!real || real === userReal) return [];
      const project: ProjectOrigin = { path, name: basename(path) || path };
      return scanConfigDir(configDir, { scope: 'project', idPrefix: `project/${path}/`, namespace: '', project });
    }),
  );
  return groups.flat();
}

// ---- Synced claude.ai skills ----------------------------------------------

const SYNCED_PLUGIN: PluginOrigin = { name: 'anthropic-skills', marketplace: 'claude.ai', enabled: true };

/**
 * Skills synced from claude.ai live in `<syncedDir>/<account>/<skillId>/`,
 * listed by `<account>/manifest.json`. Only listed folders are read, so a
 * half-written sync (Claude Code stages it in a dotfolder) is never picked
 * up. If several accounts are present, the most recently synced one wins
 * when a skill appears in more than one.
 */
async function scanSyncedSkills(syncedDir: string, warn: Warn): Promise<CatalogItem[]> {
  const accounts: { dir: string; skills: unknown[]; lastUpdated: number }[] = [];
  for (const entry of await listDir(syncedDir)) {
    if (entry.startsWith('.')) continue;
    const dir = join(syncedDir, entry);
    const manifestFile = join(dir, 'manifest.json');
    const manifest = await readJson(manifestFile);
    if (manifest.status === 'missing') continue;
    if (manifest.status === 'malformed' || !isRecord(manifest.value) || !Array.isArray(manifest.value.skills)) {
      const reason = manifest.status === 'malformed' ? manifest.reason : 'no "skills" list';
      warn(`Could not read synced skills manifest ${manifestFile}: ${reason}`);
      continue;
    }
    const lastUpdated = typeof manifest.value.lastUpdated === 'number' ? manifest.value.lastUpdated : 0;
    accounts.push({ dir, skills: manifest.value.skills, lastUpdated });
  }

  const origin = pluginOrigin(SYNCED_PLUGIN);
  const items: CatalogItem[] = [];
  const seen = new Set<string>();
  for (const account of accounts.sort((a, b) => b.lastUpdated - a.lastUpdated)) {
    for (const skill of account.skills) {
      const skillId = isRecord(skill) ? nonEmptyString(skill.skillId) : undefined;
      if (!skillId || skillId.includes('/') || skillId.includes('\\') || skillId.startsWith('.')) continue;
      const description = isRecord(skill) ? (nonEmptyString(skill.description) ?? '') : '';
      const item = await scanSkillFolder(join(account.dir, skillId), skillId, origin, description);
      if (item && !seen.has(item.id)) {
        seen.add(item.id);
        items.push(item);
      }
    }
  }
  return items;
}

// ---- File helpers -----------------------------------------------------------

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

export type JsonRead =
  | { status: 'ok'; value: unknown }
  | { status: 'missing' }
  | { status: 'malformed'; reason: string };

/** Reads a JSON file without throwing. */
export async function readJson(path: string): Promise<JsonRead> {
  let text: string;
  try {
    text = await readFile(path, 'utf8');
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return { status: 'missing' };
    return { status: 'malformed', reason: err instanceof Error ? err.message : String(err) };
  }
  try {
    return { status: 'ok', value: JSON.parse(text) as unknown };
  } catch (err) {
    return { status: 'malformed', reason: err instanceof Error ? err.message : String(err) };
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function nonEmptyString(value: unknown): string | undefined {
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;
}

export function isInside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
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
export async function kindOf(path: string): Promise<'file' | 'dir' | undefined> {
  try {
    const stats = await stat(path);
    if (stats.isFile()) return 'file';
    if (stats.isDirectory()) return 'dir';
  } catch {
    // Missing, unreadable, or a dangling symlink.
  }
  return undefined;
}
