import type { CatalogItem, ItemScope } from '../catalog/types.js';
import type { History, HistoryEntry, ItemUsage, ProjectUsage, UsageSummary } from './types.js';

/**
 * Usage stats (#10): which catalog items your prompts invoked, derived from
 * prompt history. Pure: no file access, so the browser can import the
 * helpers too. Nothing derived here is ever persisted.
 *
 * What counts as a use:
 * - A prompt starting with `/name` or `/plugin:name`, optionally followed by
 *   arguments (which are ignored). A first token containing another `/` is a
 *   file path, not a command, and isn't counted at all.
 * - An agent mention anywhere in a prompt, `@agent-name` or the picker's
 *   `@"name (agent)"` form. Each agent counts once per prompt.
 *
 * Which item a name maps to follows Claude Code's own resolution:
 * - `/plugin:name` only ever maps to that plugin's item.
 * - A bare `/name` prefers a user item, then a project item from the
 *   prompt's project (or a parent of it, nearest first), then a plugin item
 *   if exactly one plugin has that name. Within a scope a skill beats a
 *   command of the same name.
 * - Agents prefer the nearest project agent, then a user agent, then a
 *   plugin agent.
 * - Project items only match prompts typed in that project.
 *
 * A slash-command prompt that maps to nothing (a built-in like `/clear`, a
 * removed item, or a bare name two plugins share) counts toward `unmatched`.
 */
export function usageFromHistory(history: History, catalog: readonly CatalogItem[]): UsageSummary {
  const resolver = new Resolver(catalog);
  const usage = new Map<string, Tally>();
  let unmatched = 0;

  const record = (item: CatalogItem, entry: HistoryEntry) => {
    const tally: Tally = usage.get(item.id) ?? { count: 0, projects: new Map() };
    tally.count++;
    tally.lastUsedAt = latest(tally.lastUsedAt, entry.timestamp);
    if (entry.project) {
      const inProject = tally.projects.get(entry.project) ?? { count: 0 };
      inProject.count++;
      inProject.lastUsedAt = latest(inProject.lastUsedAt, entry.timestamp);
      tally.projects.set(entry.project, inProject);
    }
    usage.set(item.id, tally);
  };

  for (const entry of history.entries) {
    const command = slashCommandName(entry.prompt);
    if (command !== undefined) {
      const item = resolver.slash(command, entry.project);
      if (item) record(item, entry);
      else unmatched++;
    }
    const agents = new Set<CatalogItem>();
    for (const name of agentMentions(entry.prompt)) {
      const agent = resolver.agent(name, entry.project);
      if (agent) agents.add(agent);
    }
    for (const agent of agents) record(agent, entry);
  }

  const items: ItemUsage[] = [...usage].map(([itemId, tally]) => ({
    itemId,
    count: tally.count,
    ...(tally.lastUsedAt !== undefined && { lastUsedAt: tally.lastUsedAt }),
    projects: [...tally.projects]
      .map(([path, { count, lastUsedAt }]) => ({
        path,
        name: folderName(path),
        count,
        ...(lastUsedAt !== undefined && { lastUsedAt }),
      }))
      .sort((a, b) => b.count - a.count || a.path.localeCompare(b.path)),
  }));
  items.sort(
    (a, b) => b.count - a.count || recency(b.lastUsedAt) - recency(a.lastUsedAt) || a.itemId.localeCompare(b.itemId),
  );

  const recentlyUsed = [...items]
    .sort((a, b) => recency(b.lastUsedAt) - recency(a.lastUsedAt) || a.itemId.localeCompare(b.itemId))
    .map((item) => item.itemId);

  const neverUsed = catalog.filter((item) => isInvocable(item) && !usage.has(item.id)).map((item) => item.id);

  return {
    items,
    recentlyUsed,
    neverUsed,
    projects: projectUsage(items),
    unmatched,
    promptCount: history.entries.length,
    malformedLines: history.malformedLines,
  };
}

/** Default for `suggestFavorites`: an item needs this many uses to be suggested. */
export const SUGGESTION_MIN_USES = 3;

/**
 * Frequently used items that aren't favorites yet, most used first: the
 * "Suggested favorites" on the dashboard.
 */
export function suggestFavorites(
  summary: Pick<UsageSummary, 'items'>,
  isFavorite: (id: string) => boolean,
  { minUses = SUGGESTION_MIN_USES, limit = 6 }: { minUses?: number; limit?: number } = {},
): ItemUsage[] {
  return summary.items.filter((item) => item.count >= minUses && !isFavorite(item.itemId)).slice(0, limit);
}

// ---- Parsing prompts --------------------------------------------------------

/** A command or agent name: word characters, dots, and dashes, with `:` between namespace parts. */
const NAME = /^[\w.-]+(?::[\w.-]+)*$/;

/**
 * The command name if the prompt is a slash command (`/name args` →
 * `name`), else undefined. File paths like `/Users/me/x.png` aren't commands.
 */
function slashCommandName(prompt: string): string | undefined {
  if (!prompt.startsWith('/')) return undefined;
  const token = prompt.slice(1).split(/\s/, 1)[0] ?? '';
  return NAME.test(token) ? token : undefined;
}

/** Agent names mentioned in a prompt, as `@agent-name` or `@"name (agent)"`. */
function agentMentions(prompt: string): string[] {
  const names: string[] = [];
  for (const match of prompt.matchAll(/(?<![\w@])@agent-([\w.:-]+)/g)) {
    // Sentence punctuation right after the mention isn't part of the name.
    names.push(match[1]!.replace(/[.:-]+$/, ''));
  }
  for (const match of prompt.matchAll(/@"([^"\n]+?) \(agent\)"/g)) names.push(match[1]!);
  return names.filter((name) => NAME.test(name));
}

// ---- Resolving names to items -----------------------------------------------

interface Tally {
  count: number;
  lastUsedAt?: number;
  projects: Map<string, { count: number; lastUsedAt?: number }>;
}

/** Scope order for a bare `/name`: personal beats project (Claude Code's skill precedence). */
const SLASH_SCOPES: ItemScope[] = ['user', 'project', 'plugin'];
/** Scope order for agents: the closest definition wins. */
const AGENT_SCOPES: ItemScope[] = ['project', 'user', 'plugin'];
/** Only installed items can have been invoked; team and personal entries are not. */
const INSTALLED_SCOPES = new Set<ItemScope>(['user', 'project', 'plugin']);

function isInvocable(item: CatalogItem): boolean {
  return item.type !== 'workflow' && INSTALLED_SCOPES.has(item.scope);
}

class Resolver {
  /** Skills and commands by full invocation name, and plugin ones also by their bare name. */
  private readonly commands = new Index();
  private readonly agents = new Index();

  constructor(catalog: readonly CatalogItem[]) {
    for (const item of catalog) {
      if (!isInvocable(item)) continue;
      (item.type === 'agent' ? this.agents : this.commands).add(item);
    }
  }

  slash(name: string, project: string | undefined): CatalogItem | undefined {
    return this.resolve(this.commands, name, project, SLASH_SCOPES);
  }

  agent(name: string, project: string | undefined): CatalogItem | undefined {
    return this.resolve(this.agents, name, project, AGENT_SCOPES);
  }

  private resolve(index: Index, name: string, project: string | undefined, scopes: ItemScope[]) {
    // A namespaced name is exact: only that plugin's item.
    const candidates = name.includes(':') ? index.exact(name) : [...index.exact(name), ...index.bare(name)];
    for (const scope of scopes) {
      let inScope = candidates.filter((item) => item.scope === scope);
      if (scope === 'project') inScope = nearestProject(inScope, project);
      if (scope === 'plugin') {
        // A bare name two plugins share is ambiguous; Claude Code needs the prefix.
        const enabled = inScope.filter((item) => item.plugin?.enabled !== false);
        if (enabled.length > 0) inScope = enabled;
        if (new Set(inScope.map((item) => item.plugin?.name)).size > 1) return undefined;
      }
      const pick = preferred(inScope);
      if (pick) return pick;
    }
    return undefined;
  }
}

/** Items keyed by invocation name; plugin items also by the part after the last `:`. */
class Index {
  private readonly byName = new Map<string, CatalogItem[]>();
  private readonly byBareName = new Map<string, CatalogItem[]>();

  add(item: CatalogItem) {
    push(this.byName, item.invocationName, item);
    if (item.scope === 'plugin') {
      push(this.byBareName, item.invocationName.slice(item.invocationName.lastIndexOf(':') + 1), item);
    }
  }

  exact(name: string): CatalogItem[] {
    return this.byName.get(name) ?? [];
  }

  bare(name: string): CatalogItem[] {
    return this.byBareName.get(name) ?? [];
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Project items visible from the prompt's project: those from that project
 * or a parent of it (Claude Code loads `.claude/` up to the repo root),
 * nearest project only.
 */
function nearestProject(items: CatalogItem[], project: string | undefined): CatalogItem[] {
  if (!project) return [];
  const visible = items.filter((item) => item.project && isSameOrInside(project, item.project.path));
  const nearest = Math.max(...visible.map((item) => item.project!.path.length));
  return visible.filter((item) => item.project!.path.length === nearest);
}

/**
 * One item from a single scope: a skill beats a command of the same name
 * (as in Claude Code), then a top-level command beats a nested one, then
 * the lowest ID, so the choice is stable.
 */
function preferred(items: CatalogItem[]): CatalogItem | undefined {
  const rank = (item: CatalogItem) =>
    (item.type === 'skill' ? 0 : 2) + (item.displayName === item.invocationName.split(':').pop() ? 0 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))[0];
}

// ---- Shaping the summary ----------------------------------------------------

function projectUsage(items: ItemUsage[]): ProjectUsage[] {
  const byPath = new Map<string, ProjectUsage>();
  for (const item of items) {
    for (const { path, name, count, lastUsedAt } of item.projects) {
      const project: ProjectUsage = byPath.get(path) ?? { path, name, count: 0, items: [] };
      project.count += count;
      const last = latest(project.lastUsedAt, lastUsedAt);
      if (last !== undefined) project.lastUsedAt = last;
      project.items.push({ itemId: item.itemId, count });
      byPath.set(path, project);
    }
  }
  for (const project of byPath.values()) {
    project.items.sort((a, b) => b.count - a.count || a.itemId.localeCompare(b.itemId));
  }
  return [...byPath.values()].sort((a, b) => b.count - a.count || a.path.localeCompare(b.path));
}

function latest(a: number | undefined, b: number | undefined): number | undefined {
  if (a === undefined) return b;
  if (b === undefined) return a;
  return Math.max(a, b);
}

function recency(timestamp: number | undefined): number {
  return timestamp ?? -Infinity;
}

/** `/a/b/` → `b`. History paths are already normalized and absolute. */
function folderName(path: string): string {
  return path.split(/[\\/]/).filter(Boolean).pop() ?? path;
}

function isSameOrInside(path: string, root: string): boolean {
  if (path === root) return true;
  const base = root.replace(/[\\/]+$/, '');
  return path.startsWith(base + '/') || path.startsWith(base + '\\');
}
