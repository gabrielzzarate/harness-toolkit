import { Link } from 'react-router';
import type { DashboardCard as Card } from '../core/dashboard/resolver.js';
import { CopyButton } from './CopyButton.js';
import { useFavorites } from './favorites.js';
import { StarButton } from './StarButton.js';

export function DashboardPage() {
  const { load } = useFavorites();
  if (load.status === 'loading') return <p className="muted">Loading dashboard…</p>;
  if (load.status === 'error') return <p className="error">{load.message}</p>;

  const { sections, favoriteIds } = load.dashboard;
  if (favoriteIds.length === 0) {
    return (
      <div className="dashboard-empty">
        <h2>Your dashboard is empty</h2>
        <p className="muted">
          Star items in the <Link to="/catalog">catalog</Link> to keep them here, with their trigger ready to copy.
        </p>
      </div>
    );
  }

  return (
    <div className="dashboard">
      {sections.map((section) => (
        <section key={section.id} className="dashboard-section" aria-labelledby={`section-${section.id}`}>
          <h2 id={`section-${section.id}`} className="dashboard-section-name">
            {section.name}
          </h2>
          {section.cards.length === 0 ? (
            <p className="muted">No favorites in this section.</p>
          ) : (
            <ul className="catalog-grid">
              {section.cards.map((card) => (
                <li key={card.id}>
                  <DashboardCard card={card} />
                </li>
              ))}
            </ul>
          )}
        </section>
      ))}
    </div>
  );
}

function DashboardCard({ card }: { card: Card }) {
  return (
    <article className="card dashboard-card">
      <header className="card-header">
        <h3 className="dashboard-card-name">{card.displayName}</h3>
        <span className="badge">{card.type}</span>
        <StarButton id={card.id} name={card.displayName} />
      </header>
      <p
        className={card.description ? 'dashboard-card-description' : 'dashboard-card-description muted'}
        title={card.description || undefined}
      >
        {card.description || 'No description'}
      </p>
      {card.trigger && (
        <div className="dashboard-card-trigger">
          <code>{card.trigger}</code>
          <CopyButton text={card.trigger} />
        </div>
      )}
    </article>
  );
}
