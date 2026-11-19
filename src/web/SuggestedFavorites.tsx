import { Link } from 'react-router';
import { triggerSyntax } from '../core/catalog/trigger.js';
import { SUGGESTION_MIN_USES, suggestFavorites } from '../core/history/usage.js';
import { useFavorites } from './favorites.js';
import { StarButton } from './StarButton.js';
import { useCatalog } from './useCatalog.js';
import { absoluteTime, relativeTime, useUsage, uses } from './usage.js';

/**
 * Dashboard strip (#10): items you use often (at least
 * `SUGGESTION_MIN_USES` times in prompt history) that aren't favorites yet,
 * each with a star to add it. Hidden when there's nothing to suggest.
 */
export function SuggestedFavorites() {
  const usage = useUsage();
  const catalog = useCatalog();
  const { load, isFavorite } = useFavorites();
  if (usage.status !== 'ready' || catalog.status !== 'ready' || load.status !== 'ready') return null;

  const byId = new Map(catalog.catalog.items.map((item) => [item.id, item]));
  const suggestions = suggestFavorites(usage.usage, isFavorite).filter((s) => byId.has(s.itemId));
  if (suggestions.length === 0) return null;

  return (
    <section className="suggested-favorites" aria-labelledby="suggested-favorites-title">
      <h2 id="suggested-favorites-title" className="suggested-favorites-title">
        Suggested favorites
        <span className="muted"> · used {SUGGESTION_MIN_USES}+ times, not on your dashboard yet</span>
      </h2>
      <ul className="suggested-favorites-list">
        {suggestions.map((suggestion) => {
          const item = byId.get(suggestion.itemId)!;
          return (
            <li key={item.id} className="suggestion">
              <Link to={`/items/${encodeURIComponent(item.id)}`} className="suggestion-name">
                {triggerSyntax(item) ?? item.displayName}
              </Link>
              <span className="suggestion-meta muted">
                {uses(suggestion.count)}
                {suggestion.lastUsedAt !== undefined && (
                  <span title={absoluteTime(suggestion.lastUsedAt)}> · {relativeTime(suggestion.lastUsedAt)}</span>
                )}
              </span>
              <StarButton id={item.id} name={item.displayName} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}
