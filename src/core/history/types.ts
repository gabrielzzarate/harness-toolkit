/** A project Claude Code has been used in, discovered from prompt history. */
export interface KnownProject {
  /** Absolute, normalized path. */
  path: string;
  /** The folder name, for display. */
  name: string;
  /** Timestamp (ms) of the most recent prompt in this project, if any had one. */
  lastUsedAt?: number;
}

/** Response body of `GET /api/projects` and `POST /api/projects/rescan`. */
export interface ProjectsResponse {
  /** Projects from prompt history that still exist on disk, most recently used first. */
  projects: KnownProject[];
}

/** One prompt from the history file. Fields Claude Code didn't write are left out. */
export interface HistoryEntry {
  /** The prompt as typed, e.g. `/grill-me plan the launch`. */
  prompt: string;
  /** Milliseconds since the epoch. */
  timestamp?: number;
  /** Absolute path of the project the prompt was typed in. */
  project?: string;
}

export interface History {
  /** Entries in file order (oldest first, as Claude Code appends). */
  entries: HistoryEntry[];
  /** Lines that weren't a JSON object with a string `display`; they're skipped. */
  malformedLines: number;
}

// ---- Usage (#10) ----------------------------------------------------------

/** How often one item was used in one project. */
export interface ProjectCount {
  /** Absolute, normalized project path. */
  path: string;
  /** The folder name, for display. */
  name: string;
  count: number;
  /** Timestamp (ms) of the most recent use in this project. */
  lastUsedAt?: number;
}

/** Usage of one catalog item, derived from prompt history. */
export interface ItemUsage {
  itemId: string;
  /** Prompts that invoked the item. */
  count: number;
  /** Timestamp (ms) of the most recent use, if any use had one. */
  lastUsedAt?: number;
  /**
   * Uses per project, most first. Prompts without a project aren't listed,
   * so these can sum to less than `count`.
   */
  projects: ProjectCount[];
}

/** Everything used in one project. */
export interface ProjectUsage {
  path: string;
  name: string;
  /** Item uses in this project. */
  count: number;
  /** Timestamp (ms) of the most recent item use in this project. */
  lastUsedAt?: number;
  /** Items used here, most first. */
  items: { itemId: string; count: number }[];
}

/**
 * Usage stats over the whole prompt history. Items are referred to by
 * catalog ID; join with the catalog for names.
 */
export interface UsageSummary {
  /** Every item used at least once, most used first. */
  items: ItemUsage[];
  /** IDs of used items, most recently used first. */
  recentlyUsed: string[];
  /** IDs of invocable catalog items (skills, commands, agents) with no uses, in catalog order. */
  neverUsed: string[];
  /** Projects with at least one item use, most uses first. */
  projects: ProjectUsage[];
  /**
   * Slash-command prompts that didn't map to a catalog item: built-ins like
   * `/clear`, items that have since been removed, or ambiguous names.
   */
  unmatched: number;
  /** Well-formed history entries read. */
  promptCount: number;
  /** History lines that couldn't be parsed and were skipped. */
  malformedLines: number;
}

/** Response body of `GET /api/usage`. */
export interface UsageResponse extends UsageSummary {
  /** ISO timestamp of when the summary was computed. */
  computedAt: string;
}
