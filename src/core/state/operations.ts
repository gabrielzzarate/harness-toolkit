import type { CatalogItem } from '../catalog/types.js';
import {
  DEFAULT_SECTION_ID,
  DEFAULT_SECTION_NAME,
  STATE_VERSION,
  type ItemSnapshot,
  type State,
} from './types.js';

/**
 * Pure State Store operations. Each takes a state and returns a new one,
 * never mutating its input. An operation that changes nothing returns the
 * same object, so callers can skip a write with `next === prev`.
 */

/** The state of a fresh install: no sections, no favorites. */
export function emptyState(): State {
  return { version: STATE_VERSION, sections: [], favorites: {} };
}

/** The facts about an item worth remembering in case it disappears. */
export function snapshotOf(item: CatalogItem): ItemSnapshot {
  return {
    type: item.type,
    scope: item.scope,
    displayName: item.displayName,
    invocationName: item.invocationName,
    description: item.description,
  };
}

/**
 * Favorites an item, appending it to the default section (created if
 * needed). Favoriting an item that is already a favorite is a no-op.
 */
export function addFavorite(
  state: State,
  id: string,
  snapshot: ItemSnapshot,
  now: Date = new Date(),
): State {
  if (state.favorites[id]) return state;

  const hasDefault = state.sections.some((section) => section.id === DEFAULT_SECTION_ID);
  const sections = hasDefault
    ? state.sections
    : [...state.sections, { id: DEFAULT_SECTION_ID, name: DEFAULT_SECTION_NAME, itemIds: [] }];

  return {
    ...state,
    sections: sections.map((section) =>
      section.id === DEFAULT_SECTION_ID ? { ...section, itemIds: [...section.itemIds, id] } : section,
    ),
    favorites: { ...state.favorites, [id]: { addedAt: now.toISOString(), snapshot: { ...snapshot } } },
  };
}

/**
 * Unfavorites an item, removing it from whichever section holds it. Sections
 * are kept even when they become empty. Removing a non-favorite is a no-op.
 */
export function removeFavorite(state: State, id: string): State {
  const inSection = state.sections.some((section) => section.itemIds.includes(id));
  if (!state.favorites[id] && !inSection) return state;

  const { [id]: _removed, ...favorites } = state.favorites;
  return {
    ...state,
    sections: state.sections.map((section) =>
      section.itemIds.includes(id)
        ? { ...section, itemIds: section.itemIds.filter((itemId) => itemId !== id) }
        : section,
    ),
    favorites,
  };
}

/**
 * Updates each favorite's snapshot from the current catalog, so a favorite
 * that later disappears is remembered as it last looked. Favorites missing
 * from the catalog keep their old snapshot.
 */
export function refreshSnapshots(state: State, items: readonly CatalogItem[]): State {
  const byId = new Map(items.map((item) => [item.id, item]));
  let changed = false;
  const favorites: State['favorites'] = {};

  for (const [id, favorite] of Object.entries(state.favorites)) {
    const item = byId.get(id);
    const fresh = item ? snapshotOf(item) : undefined;
    if (fresh && !sameSnapshot(fresh, favorite.snapshot)) {
      favorites[id] = { ...favorite, snapshot: fresh };
      changed = true;
    } else {
      favorites[id] = favorite;
    }
  }

  return changed ? { ...state, favorites } : state;
}

function sameSnapshot(a: ItemSnapshot, b: ItemSnapshot): boolean {
  return (
    a.type === b.type &&
    a.scope === b.scope &&
    a.displayName === b.displayName &&
    a.invocationName === b.invocationName &&
    a.description === b.description
  );
}
