import { Link } from 'react-router';
import type { CatalogItem } from '../core/catalog/types.js';

export function CatalogGrid({ items }: { items: CatalogItem[] }) {
  if (items.length === 0) {
    return <p className="muted">No skills found in your Claude config dir.</p>;
  }
  return (
    <ul className="catalog-grid">
      {items.map((item) => (
        <li key={item.id}>
          <Link to={`/items/${encodeURIComponent(item.id)}`} className="card-link">
            <CatalogCard item={item} />
          </Link>
        </li>
      ))}
    </ul>
  );
}

function CatalogCard({ item }: { item: CatalogItem }) {
  return (
    <article className="card">
      <header className="card-header">
        <h2 className="card-name">/{item.invocationName}</h2>
        <span className="badge">{item.type}</span>
      </header>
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
