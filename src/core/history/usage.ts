import { isInvocable, ITEM_NAME, ReferenceResolver } from '../catalog/references.js';
import type { CatalogItem } from '../catalog/types.js';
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
 * Which item a name maps to follows Claude Code's own resolution (see
 * `ReferenceResolver`); project items only match prompts typed in that
 * project, and only installed items count.
 *
 * A slash-command prompt that maps to nothing (a built-in like `/clear`, a
 * removed item, or a bare name two plugins share) counts toward `unmatched`.
 */
export function usageFromHistory(history: History, catalog: readonly CatalogItem[]): UsageSummary {
  const resolver = new ReferenceResolver(catalog);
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

/**
 * The command name if the prompt is a slash command (`/name args` →
 * `name`), else undefined. File paths like `/Users/me/x.png` aren't commands.
 */
function slashCommandName(prompt: string): string | undefined {
  if (!prompt.startsWith('/')) return undefined;
  const token = prompt.slice(1).split(/\s/, 1)[0] ?? '';
  return ITEM_NAME.test(token) ? token : undefined;
}

/** Agent names mentioned in a prompt, as `@agent-name` or `@"name (agent)"`. */
function agentMentions(prompt: string): string[] {
  const names: string[] = [];
  for (const match of prompt.matchAll(/(?<![\w@])@agent-([\w.:-]+)/g)) {
    // Sentence punctuation right after the mention isn't part of the name.
    names.push(match[1]!.replace(/[.:-]+$/, ''));
  }
  for (const match of prompt.matchAll(/@"([^"\n]+?) \(agent\)"/g)) names.push(match[1]!);
  return names.filter((name) => ITEM_NAME.test(name));
}

// ---- Shaping the summary ----------------------------------------------------

interface Tally {
  count: number;
  lastUsedAt?: number;
  projects: Map<string, { count: number; lastUsedAt?: number }>;
}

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

