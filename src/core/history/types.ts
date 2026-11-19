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
