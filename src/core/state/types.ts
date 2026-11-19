import type { ItemScope, ItemType } from '../catalog/types.js';
import type { CategoryId } from '../categories/categories.js';
import type { TeamMarketplaceSetting } from '../marketplace/types.js';

export type { TeamMarketplaceSetting };

/** The schema version this build reads and writes. */
export const STATE_VERSION = 1;

/**
 * ID of the section new favorites land in when no section is chosen. It can
 * be renamed and reordered like any section (the ID stays `default`), and
 * deleted only while empty; favoriting without a section recreates it.
 * Favorites of a deleted section move here.
 */
export const DEFAULT_SECTION_ID = 'default';
export const DEFAULT_SECTION_NAME = 'Favorites';

/**
 * The personal state file (`~/.config/harness-toolkit/state.json`).
 *
 * Invariant: every key in `favorites` appears in exactly one section's
 * `itemIds`, and every ID in a section has a `favorites` entry. Sections hold
 * the order; `favorites` holds per-item data.
 */
export interface State {
  version: typeof STATE_VERSION;
  /** Dashboard sections, in display order. */
  sections: Section[];
  /** Per-favorite data, keyed by catalog item ID. */
  favorites: Record<string, Favorite>;
  /**
   * The team marketplace (#13). Absent: never asked, so the UI shows the
   * first-run picker. `null`: skipped or cleared. Optional, so files written
   * before it existed are still version 1.
   */
  teamMarketplace?: TeamMarketplaceSetting | null;
  /**
   * Categories you chose for items (#30), keyed by catalog item ID; they win
   * over frontmatter and the automatic guess. Optional, so older files are
   * still version 1.
   */
  categoryOverrides?: Record<string, CategoryId>;
}

export interface Section {
  id: string;
  name: string;
  /** Catalog item IDs, in display order. */
  itemIds: string[];
}

export interface Favorite {
  /** ISO timestamp of when the item was favorited. */
  addedAt: string;
  /** What the item looked like when last seen in the catalog. */
  snapshot: ItemSnapshot;
}

/**
 * The last-known facts about a favorited item, so the dashboard can still
 * show it after it disappears from the catalog (uninstalled or renamed).
 */
export interface ItemSnapshot {
  type: ItemType;
  scope: ItemScope;
  displayName: string;
  invocationName: string;
  description: string;
  // Origin details for a ghost card's reinstall hint. Optional: snapshots
  // written before they existed lack them (they fill in the next time the
  // item is in the catalog), and not every origin has them.
  /** Absolute path of the item's file when last seen. */
  sourcePath?: string;
  /** For `plugin` scope: the plugin that provided the item. */
  plugin?: SnapshotPlugin;
}

export interface SnapshotPlugin {
  /** The plugin's namespace, the part before `:` in the invocation name. */
  name: string;
  /** The marketplace it was installed from, when known. */
  marketplace?: string;
}
