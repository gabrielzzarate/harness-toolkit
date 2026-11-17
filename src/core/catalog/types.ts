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
}

/** Response body of `GET /api/catalog`. */
export interface CatalogResponse {
  items: CatalogItem[];
  /** ISO timestamp of when the scan ran. */
  scannedAt: string;
}
