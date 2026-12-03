import type { CatalogItem } from '../catalog/types.js';

/**
 * Types shared by the Marketplace Reader, the API, and the UI. No Node
 * imports here, so the browser build can use them.
 */

/** A marketplace Claude Code has registered (`known_marketplaces.json`). */
export interface RegisteredMarketplace {
  name: string;
  /** Where it was added from, as you'd pass it to `/plugin marketplace add`, e.g. `acme/claude-plugins`. */
  source?: string;
  /** Claude Code's local copy of it. */
  dir: string;
  /** ISO timestamp of Claude Code's last update of the local copy. */
  lastUpdated?: string;
}

/** The marketplace itself, from its `.claude-plugin/marketplace.json`. */
export interface MarketplaceInfo {
  name: string;
  description?: string;
  /** The owner's name from the manifest. */
  owner?: string;
  /** Where Claude Code added it from (see `RegisteredMarketplace.source`). */
  source?: string;
  /**
   * Claude Code's local copy of the marketplace. Team workflows live in its
   * `workflows/` folder (#14).
   */
  dir: string;
}

/**
 * Where a plugin's files come from:
 * - `local`: a folder inside the marketplace's local copy, so its items can be read.
 * - `external`: another git repo, URL, or package. Nothing is fetched; only
 *   the manifest's name and description are known until it's installed.
 */
export type PluginSource = { kind: 'local'; path: string } | { kind: 'external'; label: string };

/** One plugin listed in the marketplace manifest. */
export interface MarketplacePlugin {
  /** The name in the marketplace manifest, the part before `@` in the install command. */
  name: string;
  description?: string;
  version?: string;
  category?: string;
  /** Whether `<name>@<marketplace>` is in Claude Code's installed-plugins registry. */
  installed: boolean;
  /** `/plugin install <name>@<marketplace>`. */
  installCommand: string;
  source: PluginSource;
  /**
   * The plugin's skills, commands, and agents as read from the marketplace's
   * local copy: scope `team`, IDs `<type>:team/<plugin>:<name>`, each with a
   * `team` origin. Empty for external plugins and missing folders. For an
   * installed plugin, the catalog lists the installed copy (scope `plugin`)
   * instead.
   */
  items: CatalogItem[];
  /** Why `items` is empty, when it is for a known reason (e.g. an external source). */
  note?: string;
}

/** What the Marketplace Reader found. */
export type MarketplaceRead = MarketplaceNotAdded | MarketplaceOk;

/** The marketplace isn't registered with Claude Code (or its local copy is gone). */
export interface MarketplaceNotAdded {
  status: 'not-added';
  name: string;
  /** Why, in a sentence, for the UI. */
  reason: string;
  /**
   * The command to add it: `/plugin marketplace add <source>`. The source
   * comes from the setting when it was saved with one, else the registry,
   * else a placeholder (`<owner/repo or git URL>`) for you to fill in.
   */
  addCommand: string;
  warnings: string[];
}

export interface MarketplaceOk {
  status: 'ok';
  marketplace: MarketplaceInfo;
  /** Sorted by name. */
  plugins: MarketplacePlugin[];
  /** Problems with the manifest or a plugin, e.g. malformed JSON or a missing folder. */
  warnings: string[];
}

// ---- API shapes ------------------------------------------------------------

/** The team marketplace setting, as stored in the state file. */
export interface TeamMarketplaceSetting {
  name: string;
  /** Where to add it from, if known, e.g. `acme/claude-plugins`. Shown in the add command. */
  source?: string;
}

/** A plugin in the settings summary: everything but its items' contents. */
export type MarketplacePluginSummary = Omit<MarketplacePlugin, 'items'> & { itemCount: number };

export type TeamMarketplaceSummary =
  | MarketplaceNotAdded
  | (Omit<MarketplaceOk, 'plugins'> & { plugins: MarketplacePluginSummary[] });

/** Body of `GET /api/settings` and `PUT /api/settings`. */
export interface SettingsResponse {
  /** The chosen team marketplace; null when there is none (skipped or cleared). */
  teamMarketplace: TeamMarketplaceSetting | null;
  /** True until a team marketplace has been chosen or skipped: show the first-run picker. */
  firstRun: boolean;
  /** False until the welcome modal has been closed once: show it on load. */
  welcomeSeen: boolean;
  /** What the Marketplace Reader found for the chosen marketplace. */
  team?: TeamMarketplaceSummary;
}

/** Body of `GET /api/marketplaces`. */
export interface MarketplacesResponse {
  marketplaces: RegisteredMarketplace[];
  warnings: string[];
}
