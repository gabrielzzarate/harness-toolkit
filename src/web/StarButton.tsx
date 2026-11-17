import { useFavorites } from './favorites.js';

/**
 * Toggles whether an item is a favorite. Safe to place inside a link or a
 * clickable card: it never triggers the surrounding element.
 */
export function StarButton({ id, name }: { id: string; name: string }) {
  const { isFavorite, isPending, toggle } = useFavorites();
  const favorite = isFavorite(id);

  function onClick(event: React.MouseEvent) {
    event.preventDefault();
    event.stopPropagation();
    void toggle(id);
  }

  return (
    <button
      type="button"
      className="star-button"
      aria-pressed={favorite}
      aria-label={`Favorite ${name}`}
      title={favorite ? 'Remove from dashboard' : 'Add to dashboard'}
      disabled={isPending(id)}
      onClick={onClick}
    >
      <span aria-hidden="true">{favorite ? '★' : '☆'}</span>
    </button>
  );
}
