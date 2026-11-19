import { useSearchParams } from 'react-router';
import { categoryLabel } from '../core/categories/categories.js';
import type { CatalogItem, ItemScope, ItemType } from '../core/catalog/types.js';
import type { KnownProject } from '../core/history/types.js';

/** The types offered as filter chips, in display order. */
const FILTER_TYPES: ItemType[] = ['skill', 'command', 'agent', 'workflow'];

/**
 * Sources in display order. A chip only appears for sources the catalog
 * actually has, so project and team items slot in as their scanners land.
 */
const FILTER_SOURCES: ItemScope[] = ['user', 'plugin', 'project', 'team', 'personal'];

const SOURCE_LABEL: Record<ItemScope, string> = {
  user: 'user',
  plugin: 'plugin',
  project: 'project',
  team: 'team',
  personal: 'personal',
};

/** Install status filter for team marketplace items (#13): `yes`, `no`, or `''` for any. */
export type InstalledFilter = '' | 'yes' | 'no';

const INSTALLED_LABEL: Record<Exclude<InstalledFilter, ''>, string> = { yes: 'installed', no: 'not installed' };

export interface CatalogFilterState {
  /** Selected types. Empty means "all types". */
  types: Set<ItemType>;
  /** Selected sources. Empty means "all sources". */
  sources: Set<ItemScope>;
  /**
   * Path of a project to narrow to: what's available there, i.e. user and
   * plugin items plus that project's own. Empty means every project.
   */
  project: string;
  query: string;
  /** Narrows to team marketplace items that are (`yes`) or aren't (`no`) installed. */
  installed: InstalledFilter;
}

function parseList<T extends string>(value: string | null, allowed: readonly T[]): Set<T> {
  return new Set((value ?? '').split(',').filter((v): v is T => (allowed as readonly string[]).includes(v)));
}

function setList<T extends string>(params: URLSearchParams, key: string, order: readonly T[], selected: Set<T>) {
  const list = order.filter((value) => selected.has(value));
  if (list.length > 0) params.set(key, list.join(','));
  else params.delete(key);
}

/**
 * Filter state kept in the URL (`?type=skill,agent&source=plugin&q=review`),
 * so a filtered view survives reloads and can be linked to.
 */
export function useCatalogFilters(): [CatalogFilterState, (next: CatalogFilterState) => void] {
  const [params, setParams] = useSearchParams();

  const state: CatalogFilterState = {
    types: parseList(params.get('type'), FILTER_TYPES),
    sources: parseList(params.get('source'), FILTER_SOURCES),
    project: params.get('project') ?? '',
    query: params.get('q') ?? '',
    installed: parseInstalled(params.get('installed')),
  };

  function update(next: CatalogFilterState) {
    const nextParams = new URLSearchParams(params);
    setList(nextParams, 'type', FILTER_TYPES, next.types);
    setList(nextParams, 'source', FILTER_SOURCES, next.sources);
    if (next.project) nextParams.set('project', next.project);
    else nextParams.delete('project');
    if (next.query) nextParams.set('q', next.query);
    else nextParams.delete('q');
    if (next.installed) nextParams.set('installed', next.installed);
    else nextParams.delete('installed');
    setParams(nextParams, { replace: true });
  }

  return [state, update];
}

function parseInstalled(value: string | null): InstalledFilter {
  return value === 'yes' || value === 'no' ? value : '';
}

/**
 * Whether an item belongs under a source chip. `team` covers the team
 * marketplace's items whether or not they're installed (installed ones are
 * also `plugin` items).
 */
function inSource(item: CatalogItem, source: ItemScope): boolean {
  return item.scope === source || (source === 'team' && item.team !== undefined);
}

/** Case-insensitive match on the item's names, description, plugin, project, and category (#30). */
function matchesQuery(item: CatalogItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const origin = [item.plugin?.name ?? '', item.project?.name ?? ''];
  const category = item.category ? categoryLabel(item.category) : '';
  return [item.displayName, item.invocationName, item.description, ...origin, category].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

function countBy<K>(items: CatalogItem[], key: (item: CatalogItem) => K): Map<K, number> {
  const counts = new Map<K, number>();
  for (const item of items) counts.set(key(item), (counts.get(key(item)) ?? 0) + 1);
  return counts;
}

/** Whether an item can be used in the given project (every item can when none is chosen). */
function availableIn(item: CatalogItem, project: string): boolean {
  return !project || item.scope !== 'project' || item.project?.path === project;
}

/**
 * Applies the project filter and search, then the type and source filters.
 * Each chip group's counts reflect everything except that group, so a chip's
 * count is what you'd see by selecting it.
 */
export function filterCatalog(items: CatalogItem[], { types, sources, project, query, installed }: CatalogFilterState) {
  const searched = items.filter((item) => availableIn(item, project) && matchesQuery(item, query));
  const typeOk = (item: CatalogItem) => types.size === 0 || types.has(item.type);
  const sourceOk = (item: CatalogItem) => sources.size === 0 || [...sources].some((source) => inSource(item, source));
  const installOk = (item: CatalogItem) =>
    !installed || (item.team !== undefined && item.team.installed === (installed === 'yes'));

  const sourceCounts = countBy(searched.filter((item) => typeOk(item) && installOk(item)), (item) => item.scope);
  const installedTeamItems = searched.filter((item) => typeOk(item) && installOk(item) && item.scope !== 'team' && item.team);
  if (installedTeamItems.length > 0) sourceCounts.set('team', (sourceCounts.get('team') ?? 0) + installedTeamItems.length);
  const teamItems = searched.filter((item) => item.team && typeOk(item) && sourceOk(item));

  return {
    visible: searched.filter((item) => typeOk(item) && sourceOk(item) && installOk(item)),
    counts: countBy(searched.filter((item) => sourceOk(item) && installOk(item)), (item) => item.type),
    sourceCounts,
    /** Sources present in the whole catalog, in display order. */
    availableSources: FILTER_SOURCES.filter((source) => items.some((item) => inSource(item, source))),
    /** Team items per install status, after the other filters; empty when there are no team items. */
    installCounts: items.some((item) => item.team)
      ? new Map<Exclude<InstalledFilter, ''>, number>([
          ['yes', teamItems.filter((item) => item.team?.installed).length],
          ['no', teamItems.filter((item) => !item.team?.installed).length],
        ])
      : new Map<Exclude<InstalledFilter, ''>, number>(),
  };
}

function toggled<T>(set: Set<T>, value: T): Set<T> {
  const next = new Set(set);
  if (next.has(value)) next.delete(value);
  else next.add(value);
  return next;
}

export function CatalogFilters({
  state,
  counts,
  sourceCounts,
  availableSources,
  installCounts = new Map(),
  projects,
  onChange,
}: {
  state: CatalogFilterState;
  /** Items per type after the search and source filter are applied. */
  counts: Map<ItemType, number>;
  /** Items per source after the search and type filter are applied. */
  sourceCounts: Map<ItemScope, number>;
  availableSources: ItemScope[];
  /** Team marketplace items per install status; no chips when empty. */
  installCounts?: Map<Exclude<InstalledFilter, ''>, number>;
  /** Projects to offer in the "available in" picker. */
  projects: KnownProject[];
  onChange: (next: CatalogFilterState) => void;
}) {
  return (
    <div className="catalog-filters">
      <input
        type="search"
        className="catalog-search"
        placeholder="Search name, description, or plugin"
        aria-label="Search the catalog"
        value={state.query}
        onChange={(event) => onChange({ ...state, query: event.target.value })}
      />
      <div className="filter-chips" role="group" aria-label="Filter by type">
        {FILTER_TYPES.map((type) => (
          <button
            key={type}
            type="button"
            className="filter-chip"
            aria-pressed={state.types.has(type)}
            onClick={() => onChange({ ...state, types: toggled(state.types, type) })}
          >
            {type}
            <span className="filter-chip-count">{counts.get(type) ?? 0}</span>
          </button>
        ))}
      </div>
      {(projects.length > 0 || state.project) && (
        <select
          className="catalog-project"
          aria-label="Show items available in a project"
          value={state.project}
          onChange={(event) => onChange({ ...state, project: event.target.value })}
        >
          <option value="">All projects</option>
          {/* Keep a linked project selectable even if it's no longer discovered. */}
          {state.project && !projects.some((p) => p.path === state.project) && (
            <option value={state.project}>{state.project}</option>
          )}
          {projects.map((p) => (
            <option key={p.path} value={p.path} title={p.path}>
              Available in {p.name}
            </option>
          ))}
        </select>
      )}
      {availableSources.length > 0 && (
        <div className="filter-chips" role="group" aria-label="Filter by source">
          {availableSources.map((source) => (
            <button
              key={source}
              type="button"
              className="filter-chip filter-chip-source"
              aria-pressed={state.sources.has(source)}
              onClick={() => onChange({ ...state, sources: toggled(state.sources, source) })}
            >
              {SOURCE_LABEL[source]}
              <span className="filter-chip-count">{sourceCounts.get(source) ?? 0}</span>
            </button>
          ))}
        </div>
      )}
      {installCounts.size > 0 && (
        <div className="filter-chips" role="group" aria-label="Filter team marketplace items by install status">
          {(['yes', 'no'] as const).map((value) => (
            <button
              key={value}
              type="button"
              className="filter-chip filter-chip-installed"
              aria-pressed={state.installed === value}
              onClick={() => onChange({ ...state, installed: state.installed === value ? '' : value })}
            >
              {INSTALLED_LABEL[value]}
              <span className="filter-chip-count">{installCounts.get(value) ?? 0}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
