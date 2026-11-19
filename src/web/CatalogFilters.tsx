import { useSearchParams } from 'react-router';
import type { CatalogItem, ItemScope, ItemType } from '../core/catalog/types.js';
import type { KnownProject } from '../core/history/types.js';

/** The types offered as filter chips, in display order. */
const FILTER_TYPES: ItemType[] = ['skill', 'command', 'agent'];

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
  };

  function update(next: CatalogFilterState) {
    const nextParams = new URLSearchParams(params);
    setList(nextParams, 'type', FILTER_TYPES, next.types);
    setList(nextParams, 'source', FILTER_SOURCES, next.sources);
    if (next.project) nextParams.set('project', next.project);
    else nextParams.delete('project');
    if (next.query) nextParams.set('q', next.query);
    else nextParams.delete('q');
    setParams(nextParams, { replace: true });
  }

  return [state, update];
}

/** Case-insensitive match on the item's names, description, plugin, and project. */
function matchesQuery(item: CatalogItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  const origin = [item.plugin?.name ?? '', item.project?.name ?? ''];
  return [item.displayName, item.invocationName, item.description, ...origin].some((text) =>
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
export function filterCatalog(items: CatalogItem[], { types, sources, project, query }: CatalogFilterState) {
  const searched = items.filter((item) => availableIn(item, project) && matchesQuery(item, query));
  const typeOk = (item: CatalogItem) => types.size === 0 || types.has(item.type);
  const sourceOk = (item: CatalogItem) => sources.size === 0 || sources.has(item.scope);

  return {
    visible: searched.filter((item) => typeOk(item) && sourceOk(item)),
    counts: countBy(searched.filter(sourceOk), (item) => item.type),
    sourceCounts: countBy(searched.filter(typeOk), (item) => item.scope),
    /** Sources present in the whole catalog, in display order. */
    availableSources: FILTER_SOURCES.filter((source) => items.some((item) => item.scope === source)),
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
  projects,
  onChange,
}: {
  state: CatalogFilterState;
  /** Items per type after the search and source filter are applied. */
  counts: Map<ItemType, number>;
  /** Items per source after the search and type filter are applied. */
  sourceCounts: Map<ItemScope, number>;
  availableSources: ItemScope[];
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
    </div>
  );
}
