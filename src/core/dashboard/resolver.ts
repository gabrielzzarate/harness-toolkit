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
  /**
   * True when the item is no longer in the catalog. The card's fields then
   * come from the last-known snapshot in the state file.
   */
  missing: boolean;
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
 * order stored in the state. A favorite whose ID isn't in the catalog is
 * kept as a `missing` card built from its last-known snapshot.
 */
export function resolveDashboard(state: State, items: readonly CatalogItem[]): Dashboard {
  const byId = new Map(items.map((item) => [item.id, item]));

  const sections = state.sections.map((section) => ({
    id: section.id,
    name: section.name,
    cards: section.itemIds.map((id) => {
      const item = byId.get(id);
      if (item) return toCard(id, item, false);
      return toCard(id, state.favorites[id]?.snapshot ?? unknownSnapshot(id), true);
    }),
  }));

  return {
    sections,
    favoriteIds: sections.flatMap((section) => section.cards.map((card) => card.id)),
  };
}

function toCard(id: string, source: ItemSnapshot, missing: boolean): DashboardCard {
  return {
    id,
    type: source.type,
    scope: source.scope,
    displayName: source.displayName,
    invocationName: source.invocationName,
    description: oneLine(source.description),
    trigger: triggerSyntax(source),
    missing,
  };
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
