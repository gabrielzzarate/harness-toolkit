import type { CatalogItem, ItemScope } from './types.js';

/**
 * Resolves what you'd type in Claude Code (`/name`, `/plugin:name`,
 * `@agent-name`) to a catalog item, following Claude Code's own precedence.
 * Shared by usage stats (#10) and workflow steps (#14). Pure, so the
 * browser can use it too.
 *
 * - `/plugin:name` only ever maps to that plugin's item.
 * - A bare `/name` prefers a user item, then a project item from the
 *   context project (or a parent of it, nearest first), then a plugin item
 *   if exactly one plugin has that name. Within a scope a skill beats a
 *   command of the same name.
 * - Agents prefer the nearest project agent, then a user agent, then a
 *   plugin agent.
 * - Project items only match in their project, unless `anyProject` is set.
 * - Team items (from team marketplace plugins that aren't installed) only
 *   match with `includeTeam`, after every installed scope.
 */

/** A command or agent name: word characters, dots, and dashes, with `:` between namespace parts. */
export const ITEM_NAME = /^[\w.-]+(?::[\w.-]+)*$/;

export interface ReferenceResolverOptions {
  /**
   * With no context project, still match project items, after user and
   * plugin items, since they're available somewhere. Usage stats leave this
   * off: a prompt only sees its own project's items.
   */
  anyProject?: boolean;
  /**
   * Also match `team`-scoped items (plugins not installed yet), after every
   * installed scope. Usage stats leave this off: they can't have been invoked.
   */
  includeTeam?: boolean;
}

/** Scope order for a bare `/name`: personal beats project (Claude Code's skill precedence). */
const SLASH_SCOPES: ItemScope[] = ['user', 'project', 'plugin'];
/** Scope order for agents: the closest definition wins. */
const AGENT_SCOPES: ItemScope[] = ['project', 'user', 'plugin'];
/** Scopes whose items are installed, so Claude Code can run them. */
export const INSTALLED_SCOPES: ReadonlySet<ItemScope> = new Set<ItemScope>(['user', 'project', 'plugin']);

/** An item that can be invoked in Claude Code right now: an installed skill, command, or agent. */
export function isInvocable(item: CatalogItem): boolean {
  return item.type !== 'workflow' && INSTALLED_SCOPES.has(item.scope);
}

/** Pseudo-scope: any project's item, when there's no context project. */
type Step = ItemScope | 'any-project';

export class ReferenceResolver {
  /** Skills and commands by full invocation name, and namespaced ones also by their bare name. */
  private readonly commands = new Index();
  private readonly agents = new Index();
  private readonly options: ReferenceResolverOptions;

  constructor(catalog: readonly CatalogItem[], options: ReferenceResolverOptions = {}) {
    this.options = options;
    for (const item of catalog) {
      if (item.type === 'workflow') continue;
      if (!INSTALLED_SCOPES.has(item.scope) && !(options.includeTeam && item.scope === 'team')) continue;
      (item.type === 'agent' ? this.agents : this.commands).add(item);
    }
  }

  /** The skill or command `/name` (without the slash) maps to, typed in `project`. */
  slash(name: string, project?: string): CatalogItem | undefined {
    return this.resolve(this.commands, name, project, SLASH_SCOPES);
  }

  /** The agent `@agent-name` (just the name) maps to, mentioned in `project`. */
  agent(name: string, project?: string): CatalogItem | undefined {
    return this.resolve(this.agents, name, project, AGENT_SCOPES);
  }

  private resolve(index: Index, name: string, project: string | undefined, scopes: ItemScope[]) {
    // A namespaced name is exact: only that plugin's item.
    const candidates = name.includes(':') ? index.exact(name) : [...index.exact(name), ...index.bare(name)];
    const steps: Step[] = [...scopes];
    if (this.options.anyProject && project === undefined) steps.push('any-project');
    if (this.options.includeTeam) steps.push('team');

    for (const step of steps) {
      let inScope = candidates.filter((item) => item.scope === (step === 'any-project' ? 'project' : step));
      if (step === 'project') inScope = nearestProject(inScope, project);
      if (step === 'plugin' || step === 'team') {
        // A bare name two plugins share is ambiguous; Claude Code needs the prefix.
        const enabled = inScope.filter((item) => item.plugin?.enabled !== false);
        if (enabled.length > 0) inScope = enabled;
        if (new Set(inScope.map(pluginName)).size > 1) return undefined;
      }
      const pick = preferred(inScope);
      if (pick) return pick;
    }
    return undefined;
  }
}

/** The plugin (namespace) a plugin or team item belongs to. */
function pluginName(item: CatalogItem): string | undefined {
  return item.plugin?.name ?? item.team?.plugin ?? item.invocationName.split(':')[0];
}

/** Items keyed by invocation name; namespaced items also by the part after the last `:`. */
class Index {
  private readonly byName = new Map<string, CatalogItem[]>();
  private readonly byBareName = new Map<string, CatalogItem[]>();

  add(item: CatalogItem) {
    push(this.byName, item.invocationName, item);
    if (item.scope === 'plugin' || item.scope === 'team') {
      push(this.byBareName, item.invocationName.slice(item.invocationName.lastIndexOf(':') + 1), item);
    }
  }

  exact(name: string): CatalogItem[] {
    return this.byName.get(name) ?? [];
  }

  bare(name: string): CatalogItem[] {
    return this.byBareName.get(name) ?? [];
  }
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V) {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

/**
 * Project items visible from the context project: those from that project
 * or a parent of it (Claude Code loads `.claude/` up to the repo root),
 * nearest project only.
 */
function nearestProject(items: CatalogItem[], project: string | undefined): CatalogItem[] {
  if (!project) return [];
  const visible = items.filter((item) => item.project && isSameOrInside(project, item.project.path));
  const nearest = Math.max(...visible.map((item) => item.project!.path.length));
  return visible.filter((item) => item.project!.path.length === nearest);
}

/**
 * One item from a single scope: a skill beats a command of the same name
 * (as in Claude Code), then a top-level command beats a nested one, then
 * the lowest ID, so the choice is stable.
 */
function preferred(items: CatalogItem[]): CatalogItem | undefined {
  const rank = (item: CatalogItem) =>
    (item.type === 'skill' ? 0 : 2) + (item.displayName === item.invocationName.split(':').pop() ? 0 : 1);
  return [...items].sort((a, b) => rank(a) - rank(b) || a.id.localeCompare(b.id))[0];
}

function isSameOrInside(path: string, root: string): boolean {
  if (path === root) return true;
  const base = root.replace(/[\\/]+$/, '');
  return path.startsWith(base + '/') || path.startsWith(base + '\\');
}
