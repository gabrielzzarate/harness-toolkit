import { useSearchParams } from 'react-router';
import type { CatalogItem, ItemType } from '../core/catalog/types.js';

/** The types offered as filter chips, in display order. */
const FILTER_TYPES: ItemType[] = ['skill', 'command', 'agent'];

export interface CatalogFilterState {
  /** Selected types. Empty means "all types". */
  types: Set<ItemType>;
  query: string;
}

/**
 * Filter state kept in the URL (`?type=skill,agent&q=review`), so a filtered
 * view survives reloads and can be linked to.
 */
export function useCatalogFilters(): [CatalogFilterState, (next: CatalogFilterState) => void] {
  const [params, setParams] = useSearchParams();

  const types = new Set(
    (params.get('type') ?? '')
      .split(',')
      .filter((t): t is ItemType => (FILTER_TYPES as string[]).includes(t)),
  );
  const state: CatalogFilterState = { types, query: params.get('q') ?? '' };

  function update(next: CatalogFilterState) {
    const nextParams = new URLSearchParams(params);
    const typeList = FILTER_TYPES.filter((t) => next.types.has(t));
    if (typeList.length > 0) nextParams.set('type', typeList.join(','));
    else nextParams.delete('type');
    if (next.query) nextParams.set('q', next.query);
    else nextParams.delete('q');
    setParams(nextParams, { replace: true });
  }

  return [state, update];
}

/** Case-insensitive match on the item's names and description. */
function matchesQuery(item: CatalogItem, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return [item.displayName, item.invocationName, item.description].some((text) =>
    text.toLowerCase().includes(needle),
  );
}

/** Applies the search, then the type filter. */
export function filterCatalog(items: CatalogItem[], { types, query }: CatalogFilterState) {
  const searched = items.filter((item) => matchesQuery(item, query));
  const counts = new Map<ItemType, number>();
  for (const item of searched) counts.set(item.type, (counts.get(item.type) ?? 0) + 1);
  const visible = types.size === 0 ? searched : searched.filter((item) => types.has(item.type));
  return { visible, counts };
}

export function CatalogFilters({
  state,
  counts,
  onChange,
}: {
  state: CatalogFilterState;
  /** Items per type after the search is applied. */
  counts: Map<ItemType, number>;
  onChange: (next: CatalogFilterState) => void;
}) {
  function toggle(type: ItemType) {
    const types = new Set(state.types);
    if (types.has(type)) types.delete(type);
    else types.add(type);
    onChange({ ...state, types });
  }

  return (
    <div className="catalog-filters">
      <input
        type="search"
        className="catalog-search"
        placeholder="Search name or description"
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
            onClick={() => toggle(type)}
          >
            {type}
            <span className="filter-chip-count">{counts.get(type) ?? 0}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
