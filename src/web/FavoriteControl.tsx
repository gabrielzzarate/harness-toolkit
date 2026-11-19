import { useState } from 'react';
import { DEFAULT_SECTION_ID, DEFAULT_SECTION_NAME } from '../core/state/types.js';
import { useFavorites } from './favorites.js';

/**
 * The detail page's favorite control: pick a dashboard section, then add the
 * item there. For a favorite, the picker moves it between sections.
 */
export function FavoriteControl({ id, name }: { id: string; name: string }) {
  const { load, isFavorite, isPending, toggle, favoriteInto } = useFavorites();
  const [busy, setBusy] = useState(false);
  const [chosen, setChosen] = useState<string>();

  const sections = load.status === 'ready' ? load.dashboard.sections : [];
  const current = sections.find((section) => section.cards.some((card) => card.id === id));
  const favorite = isFavorite(id);
  // The default section is offered even after it was deleted; favoriting into it recreates it.
  const options = sections.some((section) => section.id === DEFAULT_SECTION_ID)
    ? sections
    : [...sections, { id: DEFAULT_SECTION_ID, name: DEFAULT_SECTION_NAME }];
  const selected = current?.id ?? chosen ?? DEFAULT_SECTION_ID;
  const disabled = load.status !== 'ready' || busy || isPending(id);

  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="favorite-control">
      <label>
        <span className="muted">{favorite ? 'In section' : 'Section'}</span>
        <select
          value={selected}
          disabled={disabled}
          aria-label={`Dashboard section for ${name}`}
          onChange={(event) => {
            const sectionId = event.target.value;
            setChosen(sectionId);
            if (favorite) void run(() => favoriteInto(id, sectionId));
          }}
        >
          {options.map((section) => (
            <option key={section.id} value={section.id}>
              {section.name}
            </option>
          ))}
        </select>
      </label>
      {favorite ? (
        <button type="button" className="section-action" disabled={disabled} onClick={() => void run(() => toggle(id))}>
          ★ Remove from dashboard
        </button>
      ) : (
        <button
          type="button"
          className="section-action primary"
          disabled={disabled}
          onClick={() => void run(() => favoriteInto(id, selected))}
        >
          ☆ Add to dashboard
        </button>
      )}
    </div>
  );
}
