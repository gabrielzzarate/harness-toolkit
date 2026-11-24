import type { CategoryId } from '../categories/categories.js';
import { triggerSyntax } from '../catalog/trigger.js';
import type { CatalogItem, ItemScope, ItemType } from '../catalog/types.js';
import type { ItemSnapshot, State } from '../state/types.js';

/** One favorite as the dashboard shows it. */
export interface DashboardCard {
  /** Catalog item ID. */
  id: string;
  type: ItemType;
  scope: ItemScope;
  displayName: string;
  invocationName: string;
  /** The description collapsed to a single line. */
  description: string;
  /** What to type in Claude Code, e.g. `/grill-me`. Absent for workflows. */
  trigger?: string;
  /** For a workflow in the catalog: how many steps it has (#14). */
  stepCount?: number;
  /**
   * Where the item comes from, for a "from …" line: a plugin, project, or
   * marketplace name, `claude.ai`, `your Claude config`, or `your workflows`.
   * Absent on ghost cards, whose `unavailable.origin` says it instead.
   */
  source?: string;
  /** The item's task category (#30). Absent on ghost cards. */
  category?: CategoryId;
  /** ISO timestamp of when the item was favorited, when the state file has it. */
  favoritedAt?: string;
  /**
   * True when the item is no longer in the catalog (a ghost card). The
   * card's fields then come from the last-known snapshot in the state file,
   * and `unavailable` says where it came from and how to get it back.
   */
  missing: boolean;
  /** Present exactly when `missing` is true. */
  unavailable?: Unavailable;
}

/** Where a missing favorite came from and how to get it back. */
export interface Unavailable {
  /** Human-readable origin, e.g. `Plugin toolkit (from acme-marketplace)`. */
  origin: string;
  /** How to get the item back, when its origin says enough to tell. */
  hint?: string;
  /** A command to run in Claude Code to reinstall it, e.g. `/plugin install toolkit@acme-marketplace`. */
  command?: string;
}

export interface ResolveOptions {
  /** The user's home directory; paths under it are shown as `~/…` in hints. */
  homeDir?: string;
}

export interface DashboardSection {
  id: string;
  name: string;
  cards: DashboardCard[];
}

/** Response body of `GET /api/dashboard` and of every state mutation. */
export interface Dashboard {
  /** Sections in display order, each with its cards in display order. */
  sections: DashboardSection[];
  /** Every favorited item ID, so other views can show star state. */
  favoriteIds: string[];
}

/**
 * Joins the state with the current catalog. Sections and cards keep the
 * order stored in the state. A favorite whose ID isn't in the catalog
 * becomes a ghost card (`missing`) built from its last-known snapshot, with
 * a reinstall hint where the origin is known. Presence is decided only by
 * the catalog, so a ghost turns back into a normal card as soon as its item
 * reappears.
 */
export function resolveDashboard(
  state: State,
  items: readonly CatalogItem[],
  options: ResolveOptions = {},
): Dashboard {
  const byId = new Map(items.map((item) => [item.id, item]));

  const sections = state.sections.map((section) => ({
    id: section.id,
    name: section.name,
    cards: section.itemIds.map((id): DashboardCard => {
      const addedAt = state.favorites[id]?.addedAt;
      const favoritedAt = typeof addedAt === 'string' && addedAt ? { favoritedAt: addedAt } : {};
      const item = byId.get(id);
      if (item) {
        return {
          ...toCard(id, item),
          ...(item.workflow && { stepCount: item.workflow.steps.length }),
          source: sourceOf(item),
          ...(item.category && { category: item.category }),
          ...favoritedAt,
        };
      }
      const snapshot = state.favorites[id]?.snapshot ?? unknownSnapshot(id);
      return {
        ...toCard(id, snapshot),
        ...favoritedAt,
        missing: true,
        unavailable: unavailable(id, snapshot, options),
      };
    }),
  }));

  return {
    sections,
    favoriteIds: sections.flatMap((section) => section.cards.map((card) => card.id)),
  };
}

function toCard(id: string, source: ItemSnapshot): DashboardCard {
  return {
    id,
    type: source.type,
    scope: source.scope,
    displayName: source.displayName,
    invocationName: source.invocationName,
    description: oneLine(source.description),
    trigger: triggerSyntax(source),
    missing: false,
  };
}

/** Where a catalog item comes from, as a card's "from …" line names it. */
export function sourceOf(item: CatalogItem): string {
  switch (item.scope) {
    case 'user':
      return 'your Claude config';
    case 'plugin':
      return item.plugin?.marketplace === 'claude.ai' ? 'claude.ai' : (item.plugin?.name ?? 'a plugin');
    case 'project':
      return item.project?.name ?? 'a project';
    case 'team':
      return item.team?.plugin ?? item.workflow?.marketplace ?? 'your team marketplace';
    case 'personal':
      return 'your workflows';
  }
}

/** Origin and reinstall hint for a ghost card. Tolerates hand-edited snapshots. */
function unavailable(id: string, snapshot: ItemSnapshot, { homeDir }: ResolveOptions): Unavailable {
  const sourcePath = typeof snapshot.sourcePath === 'string' && snapshot.sourcePath ? snapshot.sourcePath : undefined;
  const shown = sourcePath && homeDir ? tildify(sourcePath, homeDir) : sourcePath;

  switch (snapshot.scope) {
    case 'user': {
      const path = shown ?? conventionalUserPath(id, snapshot.type);
      return {
        origin: 'Your Claude config',
        hint: path
          ? `Restore ${path} to bring it back. If you renamed it, favorite the new name and remove this card.`
          : undefined,
      };
    }
    case 'plugin': {
      const plugin = isRecord(snapshot.plugin) ? snapshot.plugin : undefined;
      const name = typeof plugin?.name === 'string' && plugin.name ? plugin.name : pluginFromId(id);
      const marketplace = typeof plugin?.marketplace === 'string' && plugin.marketplace ? plugin.marketplace : undefined;
      if (!name) return { origin: 'A plugin' };
      if (!marketplace) {
        return {
          origin: `Plugin ${name}`,
          hint: `Reinstall the ${name} plugin from its marketplace with /plugin.`,
        };
      }
      return {
        origin: `Plugin ${name} (from ${marketplace})`,
        hint: `Reinstall the ${name} plugin to bring it back.`,
        command: `/plugin install ${name}@${marketplace}`,
      };
    }
    case 'project':
      return {
        origin: 'A project',
        hint: shown ? `Restore ${shown}, or check that the project still exists.` : undefined,
      };
    case 'team':
      return { origin: 'Team marketplace', hint: 'It is no longer listed in the team marketplace.' };
    case 'personal':
      return { origin: 'Your personal workflows', hint: 'This personal workflow was deleted.' };
    default:
      return { origin: 'Unknown' };
  }
}

/**
 * Where a user-scope item lives by convention, for snapshots saved before
 * they recorded the file path. User IDs are `type:user/<path in config dir>`.
 */
function conventionalUserPath(id: string, type: ItemType): string | undefined {
  const qualified = /^[a-z]+:user\/(.+)$/.exec(id)?.[1];
  if (!qualified) return undefined;
  switch (type) {
    case 'skill':
      return `~/.claude/skills/${qualified}/SKILL.md`;
    case 'command':
      return `~/.claude/commands/${qualified}.md`;
    case 'agent':
      return `~/.claude/agents/${qualified}.md`;
    case 'workflow':
      return undefined;
  }
}

/** The plugin namespace in a plugin ID: `skill:plugin/<plugin>:<name>`. */
function pluginFromId(id: string): string | undefined {
  return /^[a-z]+:plugin\/([^:/]+):/.exec(id)?.[1];
}

function tildify(path: string, homeDir: string): string {
  const home = homeDir.replace(/\/+$/, '');
  return home && path.startsWith(`${home}/`) ? `~${path.slice(home.length)}` : path;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

/**
 * Best-effort facts for an ID with no snapshot (a hand-edited state file).
 * IDs look like `type:scope/qualified-name`.
 */
function unknownSnapshot(id: string): ItemSnapshot {
  const match = /^(skill|command|agent|workflow):(user|plugin|project|team|personal)\/(.+)$/.exec(id);
  const name = match?.[3]?.split('/').pop() ?? id;
  return {
    type: (match?.[1] as ItemType | undefined) ?? 'skill',
    scope: (match?.[2] as ItemScope | undefined) ?? 'user',
    displayName: name,
    invocationName: name,
    description: '',
  };
}
