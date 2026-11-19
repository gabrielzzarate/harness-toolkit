/** What kind of thing a catalog item is. */
export type ItemType = 'skill' | 'command' | 'agent' | 'workflow';

/** Where a catalog item comes from. */
export type ItemScope = 'user' | 'plugin' | 'project' | 'team' | 'personal';

/**
 * One normalized entry in the catalog. Every source (user dir, plugins,
 * projects, team marketplace) is reduced to this shape.
 */
export interface CatalogItem {
  /** Stable ID: `type:scope/qualified-name`, e.g. `skill:user/grill-me`. */
  id: string;
  type: ItemType;
  scope: ItemScope;
  /** Human-facing name. */
  displayName: string;
  /** What you type after `/` in Claude Code. */
  invocationName: string;
  description: string;
  argumentHint?: string;
  /** Parsed frontmatter, or `{}` if it was missing or malformed. */
  frontmatter: Record<string, unknown>;
  /** Markdown after the frontmatter. */
  body: string;
  /** Absolute path of the file the item was read from. */
  sourcePath: string;
  /** Problems found while parsing. An empty array means the file was clean. */
  warnings: string[];
  /** Set when `scope` is `plugin`: which plugin provides the item. */
  plugin?: PluginOrigin;
  /** Set when `scope` is `project`: which project's `.claude/` folder holds the item. */
  project?: ProjectOrigin;
  /**
   * Set when the item comes from the configured team marketplace: always on
   * `team`-scoped items (plugins not installed yet), and on `plugin`-scoped
   * items whose plugin was installed from it.
   */
  team?: TeamOrigin;
}

/** The team marketplace plugin an item belongs to (#13). */
export interface TeamOrigin {
  /** The marketplace's name, e.g. `acme-plugins`. */
  marketplace: string;
  /** The plugin's name in the marketplace manifest (what you install). */
  plugin: string;
  /** Whether that plugin is in Claude Code's installed-plugins registry. */
  installed: boolean;
  /** `/plugin install <plugin>@<marketplace>`, to type in Claude Code. */
  installCommand: string;
}

/** The project a `project`-scoped item comes from. */
export interface ProjectOrigin {
  /** Absolute path of the project folder (the one containing `.claude/`). */
  path: string;
  /** The folder name, for display. */
  name: string;
}

/** The plugin a `plugin`-scoped item comes from. */
export interface PluginOrigin {
  /** The plugin's namespace, the part before `:` in the invocation name. */
  name: string;
  /** The marketplace it was installed from, e.g. `claude-plugins-official`. */
  marketplace: string;
  version?: string;
  /** False when the plugin is installed but switched off in Claude Code's settings. */
  enabled: boolean;
}

/** Response body of `GET /api/catalog`. */
export interface CatalogResponse {
  items: CatalogItem[];
  /** ISO timestamp of when the scan ran. */
  scannedAt: string;
  /**
   * Problems with a whole source rather than one item, e.g. a missing or
   * malformed plugin registry. Optional so older clients and fixtures still fit.
   */
  warnings?: string[];
}
