import { dirname, isAbsolute, join, resolve } from 'node:path';
import {
  compareItems,
  isInside,
  isRecord,
  kindOf,
  nonEmptyString,
  readJson,
  readPluginManifest,
  scanPluginDir,
  type CatalogScan,
  type Warn,
} from '../catalog/scanner.js';
import type { CatalogItem } from '../catalog/types.js';
import type {
  MarketplaceInfo,
  MarketplacePlugin,
  MarketplacePluginSummary,
  MarketplaceRead,
  PluginSource,
  RegisteredMarketplace,
  TeamMarketplaceSummary,
} from './types.js';

/**
 * The Marketplace Reader: reads one plugin marketplace from Claude Code's own
 * local copy, found through its known-marketplaces registry. It never fetches
 * anything and never writes. Claude Code owns these files' layout, so every
 * problem becomes a warning or the typed "not added yet" state, never a throw.
 */

export interface MarketplaceReadOptions {
  /** The marketplace's name, as registered with Claude Code. */
  name: string;
  /**
   * Where to add it from, when known (saved with the setting). Only used in
   * the add command shown when the marketplace isn't registered.
   */
  source?: string;
  /** `known_marketplaces.json`, usually `~/.claude/plugins/known_marketplaces.json`. */
  knownMarketplacesFile: string;
  /** `installed_plugins.json`, usually `~/.claude/plugins/installed_plugins.json`. */
  installedPluginsFile: string;
}

/** The registry files inside a Claude config dir. */
export function marketplaceFiles(claudeDir: string) {
  return {
    knownMarketplacesFile: join(claudeDir, 'plugins', 'known_marketplaces.json'),
    installedPluginsFile: join(claudeDir, 'plugins', 'installed_plugins.json'),
  };
}

/** Shown in the add command when nothing says where the marketplace lives. */
export const ADD_SOURCE_PLACEHOLDER = '<owner/repo or git URL>';

export function installCommand(plugin: string, marketplace: string): string {
  return `/plugin install ${plugin}@${marketplace}`;
}

export function addCommand(source: string | undefined): string {
  return `/plugin marketplace add ${source || ADD_SOURCE_PLACEHOLDER}`;
}

/** The marketplaces Claude Code has registered, sorted by name, for the picker. */
export async function listMarketplaces(
  knownMarketplacesFile: string,
): Promise<{ marketplaces: RegisteredMarketplace[]; warnings: string[] }> {
  const warnings: string[] = [];
  const registry = await readRegistry(knownMarketplacesFile, (message) => warnings.push(message));
  const marketplaces = Object.keys(registry)
    .sort()
    .map((name) => registered(name, registry[name], knownMarketplacesFile));
  return { marketplaces, warnings };
}

/**
 * Reads the named marketplace: its manifest, each plugin's installed status
 * and install command, and the items of plugins whose folders are inside the
 * local copy. Returns `not-added` when Claude Code doesn't know the
 * marketplace or its local copy is missing.
 */
export async function readMarketplace(options: MarketplaceReadOptions): Promise<MarketplaceRead> {
  const { name, knownMarketplacesFile, installedPluginsFile } = options;
  const warnings: string[] = [];
  const warn: Warn = (message) => warnings.push(message);

  const registry = await readRegistry(knownMarketplacesFile, warn);
  const entry = Object.hasOwn(registry, name) ? registry[name] : undefined;
  if (entry === undefined) {
    return {
      status: 'not-added',
      name,
      reason: `Claude Code hasn't added the ${name} marketplace yet.`,
      addCommand: addCommand(options.source),
      warnings,
    };
  }

  const known = registered(name, entry, knownMarketplacesFile);
  const source = options.source || known.source;
  const manifestFile = join(known.dir, '.claude-plugin', 'marketplace.json');
  if ((await kindOf(known.dir)) !== 'dir') {
    return {
      status: 'not-added',
      name,
      reason: `${name} is registered, but its local copy at ${known.dir} is missing. Run /plugin marketplace update ${name}, or remove and re-add it.`,
      addCommand: addCommand(source),
      warnings,
    };
  }

  const marketplace: MarketplaceInfo = { name, dir: known.dir, ...(source && { source }) };
  const manifestJson = await readJson(manifestFile);
  if (manifestJson.status !== 'ok' || !isRecord(manifestJson.value)) {
    const reason =
      manifestJson.status === 'missing'
        ? 'file not found'
        : manifestJson.status === 'malformed'
          ? manifestJson.reason
          : 'not a JSON object';
    warn(`Marketplace ${name}: could not read ${manifestFile}: ${reason}`);
    return { status: 'ok', marketplace, plugins: [], warnings };
  }

  const manifest = manifestJson.value;
  const metadata = isRecord(manifest.metadata) ? manifest.metadata : {};
  const description = nonEmptyString(manifest.description) ?? nonEmptyString(metadata.description);
  const owner = isRecord(manifest.owner) ? nonEmptyString(manifest.owner.name) : nonEmptyString(manifest.owner);
  if (description) marketplace.description = description;
  if (owner) marketplace.owner = owner;

  if (!Array.isArray(manifest.plugins)) {
    warn(`Marketplace ${name}: ${manifestFile} has no "plugins" list`);
    return { status: 'ok', marketplace, plugins: [], warnings };
  }

  const installed = await readInstalledKeys(installedPluginsFile, warn);
  const pluginRoot = nonEmptyString(metadata.pluginRoot);
  const seen = new Set<string>();
  const entries: Record<string, unknown>[] = [];
  manifest.plugins.forEach((plugin: unknown, index: number) => {
    const pluginName = isRecord(plugin) ? nonEmptyString(plugin.name) : undefined;
    if (!isRecord(plugin) || !pluginName) {
      warn(`Marketplace ${name}: plugin #${index + 1} in ${manifestFile} has no name; skipped`);
    } else if (seen.has(pluginName)) {
      warn(`Marketplace ${name}: plugin ${pluginName} is listed twice; kept the first`);
    } else {
      seen.add(pluginName);
      entries.push(plugin);
    }
  });

  const plugins = await Promise.all(
    entries.map((plugin) => readPlugin(plugin, { marketplace: name, root: known.dir, pluginRoot, installed, warn })),
  );
  plugins.sort((a, b) => a.name.localeCompare(b.name));
  return { status: 'ok', marketplace, plugins, warnings };
}

interface PluginContext {
  marketplace: string;
  /** The marketplace's local copy. */
  root: string;
  /** `metadata.pluginRoot`: a base folder for bare relative sources. */
  pluginRoot?: string;
  /** `<plugin>@<marketplace>` keys from the installed-plugins registry. */
  installed: Set<string>;
  warn: Warn;
}

const COMPONENT_FIELDS = ['skills', 'commands', 'agents'] as const;

async function readPlugin(entry: Record<string, unknown>, ctx: PluginContext): Promise<MarketplacePlugin> {
  const name = nonEmptyString(entry.name)!;
  const label = `${name}@${ctx.marketplace}`;
  const installed = ctx.installed.has(label);
  const command = installCommand(name, ctx.marketplace);
  const source = pluginSource(entry.source, ctx);

  const description = nonEmptyString(entry.description);
  const version = nonEmptyString(entry.version);
  const category = nonEmptyString(entry.category);
  const plugin: MarketplacePlugin = {
    name,
    ...(description && { description }),
    ...(version && { version }),
    ...(category && { category }),
    installed,
    installCommand: command,
    source,
    items: [],
  };

  if (source.kind === 'external') {
    plugin.note = `Lives outside the marketplace (${source.label}), so its contents can't be listed until it's installed.`;
    return plugin;
  }
  if ((await kindOf(source.path)) !== 'dir') {
    ctx.warn(`Marketplace ${ctx.marketplace}: plugin ${name}'s folder ${source.path} not found`);
    plugin.note = 'Its folder is missing from the marketplace.';
    return plugin;
  }

  // plugin.json is the authority unless the entry says `strict: false`, in
  // which case the marketplace entry declares the components itself. Either
  // way, component paths from the entry fill in what plugin.json leaves out.
  const pluginJson = await readPluginManifest(source.path, label, ctx.warn);
  const fromEntry = Object.fromEntries(COMPONENT_FIELDS.filter((f) => f in entry).map((f) => [f, entry[f]]));
  const manifest = entry.strict === false ? { ...pluginJson, ...fromEntry } : { ...fromEntry, ...pluginJson };

  // Same namespace rule as installed plugins, so installing turns
  // `skill:team/<ns>:x` into `skill:plugin/<ns>:x`.
  const namespace = nonEmptyString(pluginJson.name) ?? name;
  plugin.items = await scanPluginDir(
    source.path,
    manifest,
    {
      scope: 'team',
      idPrefix: `team/${namespace}:`,
      namespace: `${namespace}:`,
      team: { marketplace: ctx.marketplace, plugin: name, installed, installCommand: command },
    },
    label,
    ctx.warn,
  );
  return plugin;
}

/**
 * Resolves a manifest `source`. Relative paths point inside the local copy;
 * anything else (GitHub, git URLs, npm, commands) is external. A relative
 * path that escapes the local copy is treated as external, with a warning,
 * so a manifest can't point the reader elsewhere on disk.
 */
function pluginSource(raw: unknown, ctx: PluginContext): PluginSource {
  if (typeof raw === 'string') {
    if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) return { kind: 'external', label: raw };
    const base = ctx.pluginRoot && !raw.startsWith('.') ? resolve(ctx.root, ctx.pluginRoot) : ctx.root;
    const path = resolve(base, raw);
    if (!isAbsolute(raw) && isInside(ctx.root, path)) return { kind: 'local', path };
    ctx.warn(`Marketplace ${ctx.marketplace}: ignored plugin source ${raw} outside the marketplace folder`);
    return { kind: 'external', label: raw };
  }
  if (isRecord(raw)) {
    const kind = nonEmptyString(raw.source) ?? 'unknown';
    const where = nonEmptyString(raw.repo) ?? nonEmptyString(raw.url) ?? nonEmptyString(raw.package);
    const path = nonEmptyString(raw.path);
    if (kind === 'github' && where) return { kind: 'external', label: `GitHub ${where}` };
    if (where) return { kind: 'external', label: path ? `${where}, ${path}` : where };
    return { kind: 'external', label: `a ${kind} source` };
  }
  return { kind: 'external', label: 'an unknown source' };
}

/** `known_marketplaces.json` as a name → entry map. Missing or malformed is `{}`. */
async function readRegistry(file: string, warn: Warn): Promise<Record<string, unknown>> {
  const json = await readJson(file);
  if (json.status === 'missing') return {};
  if (json.status === 'malformed' || !isRecord(json.value)) {
    warn(`Could not read the marketplace registry ${file}: ${json.status === 'malformed' ? json.reason : 'not a JSON object'}`);
    return {};
  }
  return json.value;
}

function registered(name: string, entry: unknown, knownMarketplacesFile: string): RegisteredMarketplace {
  const record = isRecord(entry) ? entry : {};
  // Claude Code clones into `<plugins dir>/marketplaces/<name>` by default.
  const dir = nonEmptyString(record.installLocation) ?? join(dirname(knownMarketplacesFile), 'marketplaces', name);
  const source = formatSource(record.source);
  const lastUpdated = nonEmptyString(record.lastUpdated);
  return { name, dir, ...(source && { source }), ...(lastUpdated && { lastUpdated }) };
}

/** A registry `source` as you'd pass it to `/plugin marketplace add`. */
function formatSource(source: unknown): string | undefined {
  if (typeof source === 'string') return nonEmptyString(source);
  if (!isRecord(source)) return undefined;
  return nonEmptyString(source.repo) ?? nonEmptyString(source.url) ?? nonEmptyString(source.path);
}

/** `<plugin>@<marketplace>` keys of installed plugins. */
async function readInstalledKeys(file: string, warn: Warn): Promise<Set<string>> {
  const json = await readJson(file);
  if (json.status === 'missing') return new Set();
  const plugins = json.status === 'ok' && isRecord(json.value) ? json.value.plugins : undefined;
  if (!isRecord(plugins)) {
    const reason = json.status === 'malformed' ? json.reason : 'no "plugins" object';
    warn(`Could not read the installed-plugins registry ${file}: ${reason}; treating every team plugin as not installed.`);
    return new Set();
  }
  return new Set(Object.keys(plugins));
}

// ---- Composing with the catalog --------------------------------------------

/**
 * Adds the team marketplace to a catalog scan:
 * - items of plugins that aren't installed join as `team`-scoped items;
 * - installed `plugin`-scoped items from that marketplace gain a `team`
 *   origin (installed: true), so the team filter and badges include them;
 * - a `not-added` read becomes a catalog warning.
 * Pass `undefined` when no team marketplace is configured.
 */
export function withTeamMarketplace(scan: CatalogScan, read: MarketplaceRead | undefined): CatalogScan {
  if (!read) return scan;
  if (read.status === 'not-added') {
    return {
      items: scan.items,
      warnings: [...scan.warnings, ...read.warnings, `Team marketplace: ${read.reason} See Settings.`],
    };
  }

  const name = read.marketplace.name;
  // The scanner names an installed plugin by its plugin.json name (its
  // namespace), which almost always matches its marketplace name; the
  // install command needs the latter.
  const marketplaceName = new Map<string, string>();
  for (const plugin of read.plugins) {
    marketplaceName.set(plugin.name, plugin.name);
    for (const item of plugin.items) marketplaceName.set(item.invocationName.split(':')[0]!, plugin.name);
  }

  const tagged = scan.items.map((item): CatalogItem => {
    if (item.scope !== 'plugin' || item.plugin?.marketplace !== name) return item;
    const plugin = marketplaceName.get(item.plugin.name) ?? item.plugin.name;
    return { ...item, team: { marketplace: name, plugin, installed: true, installCommand: installCommand(plugin, name) } };
  });
  const notInstalled = read.plugins.filter((plugin) => !plugin.installed).flatMap((plugin) => plugin.items);
  return { items: [...tagged, ...notInstalled].sort(compareItems), warnings: [...scan.warnings, ...read.warnings] };
}

// ---- Plugin categories (#30) -----------------------------------------------

/**
 * Every registered marketplace's plugin categories, from each manifest's
 * `plugins[].category`, keyed `<plugin>@<marketplace>`. The Categorizer
 * falls back to them for plugin and team items. Unreadable manifests are
 * skipped silently: categories are a hint, and `readMarketplace` already
 * reports problems with the team marketplace.
 */
export async function readPluginCategories(knownMarketplacesFile: string): Promise<Map<string, string>> {
  const categories = new Map<string, string>();
  const { marketplaces } = await listMarketplaces(knownMarketplacesFile);
  await Promise.all(
    marketplaces.map(async ({ name, dir }) => {
      const manifest = await readJson(join(dir, '.claude-plugin', 'marketplace.json'));
      if (manifest.status !== 'ok' || !isRecord(manifest.value) || !Array.isArray(manifest.value.plugins)) return;
      for (const plugin of manifest.value.plugins) {
        if (!isRecord(plugin)) continue;
        const pluginName = nonEmptyString(plugin.name);
        const category = nonEmptyString(plugin.category);
        if (pluginName && category) categories.set(`${pluginName}@${name}`, category);
      }
    }),
  );
  return categories;
}

/** The reader's result without item contents, for the settings API. */
export function summarize(read: MarketplaceRead): TeamMarketplaceSummary {
  if (read.status === 'not-added') return read;
  const plugins: MarketplacePluginSummary[] = read.plugins.map(({ items, ...plugin }) => ({
    ...plugin,
    itemCount: items.length,
  }));
  return { ...read, plugins };
}
