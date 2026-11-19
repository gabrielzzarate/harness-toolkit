import { Link } from 'react-router';
import { triggerSyntax } from '../core/catalog/trigger.js';
import type { CatalogItem } from '../core/catalog/types.js';
import { CatalogFilters, filterCatalog, useCatalogFilters } from './CatalogFilters.js';
import { StarButton } from './StarButton.js';

export function CatalogGrid({ items }: { items: CatalogItem[] }) {
  const [filters, setFilters] = useCatalogFilters();

  if (items.length === 0) {
    return <p className="muted">No skills, commands, or agents found in your Claude config dir.</p>;
  }

  const { visible, counts, sourceCounts, availableSources } = filterCatalog(items, filters);
  return (
    <>
      <CatalogFilters
        state={filters}
        counts={counts}
        sourceCounts={sourceCounts}
        availableSources={availableSources}
        onChange={setFilters}
      />
      {visible.length === 0 ? (
        <p className="muted">No items match these filters.</p>
      ) : (
        <ul className="catalog-grid">
          {visible.map((item) => (
            <li key={item.id}>
              <CatalogCard item={item} />
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function CatalogCard({ item }: { item: CatalogItem }) {
  return (
    <article className="card">
      <header className="card-header">
        <h2 className="card-name">
          {/* Stretched link: covers the whole card, so buttons in the card stay outside it. */}
          <Link to={`/items/${encodeURIComponent(item.id)}`} className="card-link">
            <BreakAfterColons text={triggerSyntax(item) ?? item.displayName} />
          </Link>
        </h2>
        <span className="badge">{item.type}</span>
        <StarButton id={item.id} name={item.displayName} />
      </header>
      <OriginLabel item={item} />
      {item.displayName !== item.invocationName && !item.invocationName.endsWith(`:${item.displayName}`) && (
        <p className="card-path muted">{item.displayName}</p>
      )}
      <p className={item.description ? 'card-description' : 'card-description muted'}>
        {item.description || 'No description'}
      </p>
      {item.warnings.length > 0 && (
        <p className="card-warning" title={item.warnings.join('\n')}>
          ⚠ {item.warnings[0]}
        </p>
      )}
    </article>
  );
}

/** Where a non-user item comes from, e.g. the plugin that provides it. */
function OriginLabel({ item }: { item: CatalogItem }) {
  if (!item.plugin) return null;
  return (
    <p className="card-origin muted">
      <span className="card-origin-kind">plugin</span> {item.plugin.name}
      {!item.plugin.enabled && <span className="card-origin-disabled">disabled</span>}
    </p>
  );
}

/** Lets long namespaced names (`/mattpocock-skills:grilling`) wrap after the namespace. */
function BreakAfterColons({ text }: { text: string }) {
  const parts = text.split(':');
  return parts.map((part, i) => (
    <span key={i}>
      {part}
      {i < parts.length - 1 && (
        <>
          :<wbr />
        </>
      )}
    </span>
  ));
}
