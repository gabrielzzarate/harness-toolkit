import type { CategoryId, CategorySource } from '../categories/categories.js';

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
  /** Set exactly when `type` is `workflow`: its steps, resolved against the catalog (#14). */
  workflow?: WorkflowInfo;
  /**
   * The item's task category (#30), set by the server on every item it
   * serves (absent only on items that never went through it, e.g. tests).
   */
  category?: CategoryId;
  /** Where `category` came from: your override, the item's frontmatter, or the automatic guess. */
  categorySource?: CategorySource;
}

/** A workflow item's steps, in order, each resolved against the catalog (#14). */
export interface WorkflowInfo {
  steps: ResolvedStep[];
  /** For team workflows: the team marketplace whose `workflows/` folder holds the file. */
  marketplace?: string;
}

/** One workflow step as written: an item reference plus optional notes. */
export interface WorkflowStep {
  /**
   * What the step refers to, as written: trigger syntax (`/grill-me`,
   * `/plugin:name`, `@agent-reviewer`), a bare name, or a full item ID.
   */
  use: string;
  notes?: string;
}

/**
 * A step with what its reference resolved to:
 * - `available`: an installed item (user, project, or plugin scope), or another workflow;
 * - `not-installed`: only a team marketplace item whose plugin isn't installed;
 * - `not-found`: nothing in the catalog.
 */
export type ResolvedStep = WorkflowStep &
  (
    | { status: 'available'; item: StepItem }
    | { status: 'not-installed'; item: StepItem; installCommand?: string }
    | { status: 'not-found' }
  );

/** The item a step resolved to, with what the detail page needs to show it. */
export interface StepItem {
  id: string;
  type: ItemType;
  scope: ItemScope;
  displayName: string;
  /** What to type in Claude Code: the step's own trigger text when it was written as one. Absent for workflows. */
  trigger?: string;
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
  /** ISO timestamp of when the plugin was installed, from Claude Code's plugin registry. */
  installedAt?: string;
  /** ISO timestamp of the plugin's last update, from Claude Code's plugin registry. */
  lastUpdated?: string;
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
