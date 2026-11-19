import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { compareItems, type CatalogScan } from '../catalog/scanner.js';
import type { MarketplaceRead } from '../marketplace/types.js';
import type { PersonalWorkflow } from '../state/types.js';
import { parseWorkflow, workflowName } from './parser.js';
import { workflowItems, type WorkflowSource } from './resolve.js';

/**
 * Reads team workflow files (#14) and composes them into the catalog. Like
 * the other readers it never throws: an unreadable file becomes a warning.
 */

export interface WorkflowsRead {
  sources: WorkflowSource[];
  warnings: string[];
}

const NONE: WorkflowsRead = { sources: [], warnings: [] };

/**
 * Every `*.md` file directly in `dir` (except a `README.md`), parsed, in
 * file-name order. A missing folder has no workflows and no warning.
 */
export async function readWorkflowsDir(
  dir: string,
  origin: Pick<WorkflowSource, 'scope' | 'marketplace'>,
): Promise<WorkflowsRead> {
  let entries;
  try {
    entries = await readdir(dir, { withFileTypes: true });
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === 'ENOENT' || code === 'ENOTDIR') return NONE;
    return { sources: [], warnings: [`Could not read the workflows folder ${dir}: ${(err as Error).message}`] };
  }

  const files = entries
    .filter((entry) => (entry.isFile() || entry.isSymbolicLink()) && /\.md$/i.test(entry.name))
    .filter((entry) => entry.name.toLowerCase() !== 'readme.md')
    .map((entry) => entry.name)
    .sort();

  const warnings: string[] = [];
  const sources: WorkflowSource[] = [];
  await Promise.all(
    files.map(async (fileName, index) => {
      const sourcePath = join(dir, fileName);
      let markdown: string;
      try {
        markdown = await readFile(sourcePath, 'utf8');
      } catch (err) {
        warnings.push(`Could not read workflow ${sourcePath}: ${(err as Error).message}`);
        return;
      }
      const { workflow, frontmatter, warnings: parseWarnings } = parseWorkflow(markdown, { fileName });
      sources[index] = {
        ...origin,
        name: workflowName(fileName),
        workflow,
        frontmatter,
        sourcePath,
        warnings: parseWarnings,
      };
    }),
  );
  return { sources: sources.filter(Boolean), warnings };
}

/**
 * The team marketplace's workflows, from the `workflows/` folder of Claude
 * Code's local copy. None unless the marketplace read is `ok`.
 */
export async function readTeamWorkflows(read: MarketplaceRead | undefined): Promise<WorkflowsRead> {
  if (read?.status !== 'ok') return NONE;
  const { dir, name } = read.marketplace;
  return readWorkflowsDir(join(dir, 'workflows'), { scope: 'team', marketplace: name });
}

/**
 * Personal workflows (#15) from the state file, ready to join the catalog as
 * `workflow:personal/<name>`. Their source path is the state file itself.
 * Stored workflows were validated when saved, so they carry no warnings.
 */
export function personalWorkflowSources(
  workflows: Readonly<Record<string, PersonalWorkflow>> | undefined,
  statePath: string,
): WorkflowSource[] {
  return Object.entries(workflows ?? {}).map(([name, { title, description, steps, body }]) => ({
    scope: 'personal',
    name,
    workflow: { title, description, steps, body },
    sourcePath: statePath,
    warnings: [],
  }));
}

/** Team and personal workflows together, so steps in either can refer to the other. */
export function mergeWorkflowReads(...reads: WorkflowsRead[]): WorkflowsRead {
  return {
    sources: reads.flatMap((read) => read.sources),
    warnings: reads.flatMap((read) => read.warnings),
  };
}

/**
 * Adds workflows to a catalog scan as `workflow:<scope>/<name>` items, with
 * steps resolved against the whole catalog. Compose it after the team
 * marketplace, so steps can resolve to team items you haven't installed.
 */
export function withWorkflows(scan: CatalogScan, read: WorkflowsRead): CatalogScan {
  if (read.sources.length === 0 && read.warnings.length === 0) return scan;
  const taken = new Set(scan.items.map((item) => item.id));
  const warnings = [...scan.warnings, ...read.warnings];
  const added = workflowItems(read.sources, scan.items).filter((item) => {
    if (!taken.has(item.id)) return taken.add(item.id);
    warnings.push(`Duplicate item ID ${item.id}: skipped ${item.sourcePath}`);
    return false;
  });
  return { items: [...scan.items, ...added].sort(compareItems), warnings };
}
