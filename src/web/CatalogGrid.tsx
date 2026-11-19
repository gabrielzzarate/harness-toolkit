import { useCallback, useState } from 'react';
import { Link } from 'react-router';
import { CATEGORIES, OTHER, type CategoryId } from '../core/categories/categories.js';
import { triggerSyntax } from '../core/catalog/trigger.js';
import type { CatalogItem } from '../core/catalog/types.js';
import type { KnownProject } from '../core/history/types.js';
import { CatalogFilters, filterCatalog, useCatalogFilters } from './CatalogFilters.js';
import { StarButton } from './StarButton.js';

/**
 * The catalog as a grouped compact list (#30): one dense row per item under
 * collapsible task-category sections, with a sticky jump bar. Filters and
 * search apply first; categories left empty by them are hidden.
 */
export function CatalogGrid({ items, projects = [] }: { items: CatalogItem[]; projects?: KnownProject[] }) {
  const [filters, setFilters] = useCatalogFilters();
  const { isCollapsed, toggle, setAll } = useCollapsedCategories();

  if (items.length === 0) {
    return <p className="muted">No skills, commands, or agents found in your Claude config dir.</p>;
  }

  const { visible, counts, sourceCounts, availableSources, installCounts } = filterCatalog(items, filters);
  const groups = groupByCategory(visible);
  const allCollapsed = groups.every((group) => isCollapsed(group.id));

  function jumpTo(id: CategoryId) {
    if (isCollapsed(id)) toggle(id);
    // After the section has expanded, so it scrolls to its final position.
    requestAnimationFrame(() => {
      const section = document.getElementById(sectionId(id));
      section?.scrollIntoView({ block: 'start' });
      section?.querySelector<HTMLButtonElement>('.category-toggle')?.focus({ preventScroll: true });
    });
  }

  return (
    <>
      <CatalogFilters
        state={filters}
        counts={counts}
        sourceCounts={sourceCounts}
        availableSources={availableSources}
        installCounts={installCounts}
        projects={projects}
        onChange={setFilters}
      />
      {visible.length === 0 ? (
        <p className="muted">No items match these filters.</p>
      ) : (
        <>
          <nav className="category-jump" aria-label="Jump to category">
            <ul className="category-jump-list">
              {groups.map((group) => (
                <li key={group.id}>
                  <a
                    href={`#${sectionId(group.id)}`}
                    className="category-chip"
                    onClick={(event) => {
                      event.preventDefault();
                      jumpTo(group.id);
                    }}
                  >
                    {group.label}
                    <span className="filter-chip-count">{group.items.length}</span>
                  </a>
                </li>
              ))}
            </ul>
            <button
              type="button"
              className="category-collapse-all"
              onClick={() => setAll(groups.map((group) => group.id), !allCollapsed)}
            >
              {allCollapsed ? 'Expand all' : 'Collapse all'}
            </button>
          </nav>
          {groups.map((group) => (
            <CategorySection key={group.id} group={group} collapsed={isCollapsed(group.id)} onToggle={() => toggle(group.id)} />
          ))}
        </>
      )}
    </>
  );
}

interface CategoryGroup {
  id: CategoryId;
  label: string;
  items: CatalogItem[];
}

/** Non-empty categories in display order, each sorted by name. */
export function groupByCategory(items: readonly CatalogItem[]): CategoryGroup[] {
  const byCategory = new Map<CategoryId, CatalogItem[]>();
  for (const item of items) {
    const id = item.category ?? OTHER;
    byCategory.set(id, [...(byCategory.get(id) ?? []), item]);
  }
  return CATEGORIES.flatMap(({ id, label }) => {
    const members = byCategory.get(id);
    if (!members) return [];
    const sorted = [...members].sort(
      (a, b) => a.displayName.localeCompare(b.displayName, undefined, { sensitivity: 'base' }) || a.id.localeCompare(b.id),
    );
    return [{ id, label, items: sorted }];
  });
}

const sectionId = (id: CategoryId) => `category-${id}`;

function CategorySection({ group, collapsed, onToggle }: { group: CategoryGroup; collapsed: boolean; onToggle: () => void }) {
  const listId = `${sectionId(group.id)}-items`;
  return (
    <section className="category-section" id={sectionId(group.id)}>
      <h2 className="category-heading">
        <button type="button" className="category-toggle" aria-expanded={!collapsed} aria-controls={listId} onClick={onToggle}>
          <span className="category-caret" aria-hidden="true">
            ▸
          </span>
          {group.label}
          <span className="category-count">{group.items.length}</span>
        </button>
      </h2>
      {!collapsed && (
        <ul className="item-list" id={listId}>
          {group.items.map((item) => (
            <ItemRow key={item.id} item={item} />
          ))}
        </ul>
      )}
    </section>
  );
}

function ItemRow({ item }: { item: CatalogItem }) {
  const trigger = triggerSyntax(item) ?? item.displayName;
  const origin = originOf(item);
  return (
    <li className="item-row">
      {/* Stretched link: covers the whole row, so the star button stays outside it. */}
      <Link to={`/items/${encodeURIComponent(item.id)}`} className="item-row-link" title={trigger}>
        <Trigger text={trigger} />
      </Link>
      <span className="item-row-type">{item.type}</span>
      <span className="item-row-origin" title={origin.title}>
        {origin.label}
      </span>
      <span className={item.description ? 'item-row-description' : 'item-row-description is-empty'} title={item.description || undefined}>
        {item.description || 'No description'}
      </span>
      <RowMarkers item={item} />
      <StarButton id={item.id} name={item.displayName} />
    </li>
  );
}

/**
 * `/plugin:name`, with the namespace muted and shrinking first, so a long
 * trigger keeps the part that tells items apart: `/mattpo…:grill-me`.
 */
function Trigger({ text }: { text: string }) {
  const colon = text.lastIndexOf(':');
  if (colon <= 0) return <span className="item-row-name">{text}</span>;
  return (
    <>
      <span className="item-row-namespace">{text.slice(0, colon)}</span>
      <span className="item-row-name">
        <span className="item-row-colon">:</span>
        {text.slice(colon + 1)}
      </span>
    </>
  );
}

/** Where an item comes from, short: its plugin, project, or team plugin; else its scope. */
function originOf(item: CatalogItem): { label: string; title?: string } {
  if (item.project) return { label: item.project.name, title: `Project ${item.project.path}` };
  if (item.plugin) return { label: item.plugin.name, title: `Plugin ${item.plugin.name} from ${item.plugin.marketplace}` };
  if (item.team) return { label: item.team.plugin, title: `Team plugin ${item.team.plugin} from ${item.team.marketplace}` };
  if (item.workflow?.marketplace) return { label: item.workflow.marketplace, title: `Team workflow from ${item.workflow.marketplace}` };
  return { label: item.scope };
}

/** Small flags that used to live on the cards: problems, a disabled plugin, install status, workflow steps. */
function RowMarkers({ item }: { item: CatalogItem }) {
  const steps = item.workflow?.steps;
  const unavailable = steps?.filter((step) => step.status !== 'available').length ?? 0;
  return (
    <span className="item-row-markers">
      {steps && (
        <span className="row-marker" title={unavailable > 0 ? `${unavailable} step(s) unavailable` : undefined}>
          {steps.length} {steps.length === 1 ? 'step' : 'steps'}
          {unavailable > 0 && <span className="row-marker-warn"> · {unavailable} ✕</span>}
        </span>
      )}
      {item.team && !item.team.installed && (
        <span className="row-marker row-marker-warn" title={item.team.installCommand}>
          not installed
        </span>
      )}
      {item.plugin && !item.plugin.enabled && (
        <span className="row-marker" title="Plugin is disabled in Claude Code settings">
          disabled
        </span>
      )}
      {item.warnings.length > 0 && (
        <span className="row-marker row-marker-warn" title={item.warnings.join('\n')}>
          <span aria-hidden="true">⚠</span>
          <span className="visually-hidden">{item.warnings.length} warning(s)</span>
        </span>
      )}
    </span>
  );
}

const COLLAPSED_KEY = 'harness-toolkit:collapsed-categories';

function readCollapsed(): Set<string> {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(COLLAPSED_KEY) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeCollapsed(ids: Set<string>) {
  try {
    localStorage.setItem(COLLAPSED_KEY, JSON.stringify([...ids]));
  } catch {
    // Private mode or blocked storage: collapse state just isn't remembered.
  }
}

/** Which category sections are collapsed, remembered in localStorage. */
function useCollapsedCategories() {
  const [collapsed, setCollapsed] = useState(readCollapsed);
  const update = useCallback((change: (prev: Set<string>) => Set<string>) => {
    setCollapsed((prev) => {
      const next = change(prev);
      writeCollapsed(next);
      return next;
    });
  }, []);
  return {
    isCollapsed: (id: CategoryId) => collapsed.has(id),
    toggle: (id: CategoryId) =>
      update((prev) => {
        const next = new Set(prev);
        if (!next.delete(id)) next.add(id);
        return next;
      }),
    setAll: (ids: CategoryId[], value: boolean) =>
      update((prev) => {
        const next = new Set(prev);
        for (const id of ids) {
          if (value) next.add(id);
          else next.delete(id);
        }
        return next;
      }),
  };
}
