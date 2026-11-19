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

  const { visible, counts } = filterCatalog(items, filters);
  return (
    <>
      <CatalogFilters state={filters} counts={counts} onChange={setFilters} />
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
            {triggerSyntax(item) ?? item.displayName}
          </Link>
        </h2>
        <span className="badge">{item.type}</span>
        <StarButton id={item.id} name={item.displayName} />
      </header>
      {item.displayName !== item.invocationName && (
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
