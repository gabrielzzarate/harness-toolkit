import { ITEM_NAME, ReferenceResolver } from '../catalog/references.js';
import { triggerSyntax } from '../catalog/trigger.js';
import type { CatalogItem, ResolvedStep, StepItem, WorkflowStep } from '../catalog/types.js';
import type { Workflow } from './parser.js';

/**
 * Step resolution (#14): what each workflow step refers to in the current
 * catalog. Pure, so the browser can use it too.
 *
 * A step's `use` can be:
 * - trigger syntax, as you'd type it: `/name`, `/plugin:name` (anything
 *   after the name, like arguments, is ignored), or `@agent-name`;
 * - a bare name (`grill-me`): a skill or command, else an agent;
 * - a full item ID (`skill:plugin/mattpocock-skills:grilling`). A plugin or
 *   team ID also matches the same item after it's installed or uninstalled.
 *
 * Names resolve like Claude Code does (`ReferenceResolver`), scope-agnostic:
 * installed items first (user, then plugin, then any project's), then team
 * marketplace items you haven't installed. So one workflow file works for
 * every teammate, whatever they have installed.
 */

/** A workflow ready to join the catalog, before its steps are resolved. */
export interface WorkflowSource {
  scope: 'team' | 'personal';
  /** The ID key: `workflow:<scope>/<name>`. For files, the file name without `.md`. */
  name: string;
  workflow: Workflow;
  /** The raw frontmatter, for the detail page's metadata. Defaults to `{}`. */
  frontmatter?: Record<string, unknown>;
  /** Where it's stored: the workflow file, or the state file for personal workflows. */
  sourcePath: string;
  warnings: string[];
  /** For team workflows: the marketplace whose `workflows/` folder holds it. */
  marketplace?: string;
}

/** Resolves each step of a workflow against the catalog. */
export function resolveSteps(workflow: Pick<Workflow, 'steps'>, items: readonly CatalogItem[]): ResolvedStep[] {
  const resolve = stepResolver(items);
  return workflow.steps.map(resolve);
}

/**
 * Catalog items for workflows, with their steps resolved against `items`
 * plus the workflows themselves (a step may name another workflow by ID).
 */
export function workflowItems(sources: readonly WorkflowSource[], items: readonly CatalogItem[]): CatalogItem[] {
  const unresolved = sources.map(toItem);
  const resolve = stepResolver([...items, ...unresolved]);
  return unresolved.map((item, index) => ({
    ...item,
    workflow: { ...item.workflow!, steps: sources[index]!.workflow.steps.map(resolve) },
  }));
}

/** Workflows with a step that resolved to the item, in catalog order. */
export function workflowsUsing(itemId: string, items: readonly CatalogItem[]): CatalogItem[] {
  return items.filter(
    (item) =>
      item.id !== itemId &&
      item.workflow?.steps.some((step) => step.status !== 'not-found' && step.item.id === itemId),
  );
}

function toItem(source: WorkflowSource): CatalogItem {
  const { workflow } = source;
  return {
    id: `workflow:${source.scope}/${source.name}`,
    type: 'workflow',
    scope: source.scope,
    displayName: workflow.title,
    invocationName: source.name,
    description: workflow.description,
    frontmatter: source.frontmatter ?? {},
    body: workflow.body,
    sourcePath: source.sourcePath,
    warnings: source.warnings,
    workflow: { steps: [], ...(source.marketplace && { marketplace: source.marketplace }) },
  };
}

// ---- Resolving one step ------------------------------------------------------

const ITEM_ID = /^(skill|command|agent|workflow):(user|plugin|project|team|personal)\/(.+)$/;

type Reference =
  | { kind: 'id'; id: string }
  /** `trigger` is set when the step was written as trigger syntax, to copy as written. */
  | { kind: 'slash' | 'agent' | 'name'; name: string; trigger?: string };

function parseReference(use: string): Reference | undefined {
  const text = use.trim();
  if (ITEM_ID.test(text)) return { kind: 'id', id: text };
  if (text.startsWith('/')) {
    const name = text.slice(1).split(/\s/, 1)[0] ?? '';
    return ITEM_NAME.test(name) ? { kind: 'slash', name, trigger: text } : undefined;
  }
  const quoted = /^@"([^"\n]+?) \(agent\)"$/.exec(text);
  if (quoted) return { kind: 'agent', name: quoted[1]!, trigger: text };
  const mention = /^@(agent-)?([\w.:-]+)$/.exec(text);
  if (mention) {
    return { kind: 'agent', name: mention[2]!, ...(mention[1] && { trigger: text }) };
  }
  return ITEM_NAME.test(text) ? { kind: 'name', name: text } : undefined;
}

function stepResolver(items: readonly CatalogItem[]): (step: WorkflowStep) => ResolvedStep {
  const byId = new Map(items.map((item) => [item.id, item]));
  const names = new ReferenceResolver(items, { anyProject: true, includeTeam: true });

  const find = (reference: Reference): CatalogItem | undefined => {
    switch (reference.kind) {
      case 'id':
        return byId.get(reference.id) ?? byId.get(swapInstallScope(reference.id));
      case 'slash':
        return names.slash(reference.name);
      case 'agent':
        return names.agent(reference.name);
      case 'name':
        return names.slash(reference.name) ?? names.agent(reference.name);
    }
  };

  return (step) => {
    const reference = parseReference(step.use);
    const item = reference && find(reference);
    if (!item) return { ...step, status: 'not-found' };
    const trigger = reference.kind !== 'id' && reference.trigger ? reference.trigger : triggerSyntax(item);
    const target: StepItem = {
      id: item.id,
      type: item.type,
      scope: item.scope,
      displayName: item.displayName,
      ...(trigger && { trigger }),
    };
    if (item.scope === 'team' && item.type !== 'workflow') {
      return {
        ...step,
        status: 'not-installed',
        item: target,
        ...(item.team && { installCommand: item.team.installCommand }),
      };
    }
    return { ...step, status: 'available', item: target };
  };
}

/** `skill:team/p:x` ↔ `skill:plugin/p:x`: the same plugin item before and after installing. */
function swapInstallScope(id: string): string {
  const match = ITEM_ID.exec(id);
  if (!match) return id;
  const [, type, scope, rest] = match;
  if (scope === 'team') return `${type}:plugin/${rest}`;
  if (scope === 'plugin') return `${type}:team/${rest}`;
  return id;
}

