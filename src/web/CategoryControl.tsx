import { useEffect, useState } from 'react';
import { CATEGORIES, OTHER, parseCategory, type CategoryId, type CategorySource } from '../core/categories/categories.js';
import type { CatalogItem } from '../core/catalog/types.js';
import { setItemCategory } from './api.js';

const SOURCE_LABEL: Record<CategorySource, string> = {
  auto: 'auto',
  frontmatter: 'from frontmatter',
  override: 'set by you',
};

/**
 * The item's category (#30) with where it came from, a select to change it
 * (saved as an override in the state file), and a reset. The server
 * refreshes the catalog on change, so the page also refetches via
 * `catalog-changed`; until then this shows the server's answer.
 */
export function CategoryControl({ item }: { item: CatalogItem }) {
  const [saved, setSaved] = useState<{ category: CategoryId; source: CategorySource }>();
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string>();

  // Once the item itself catches up (or changes elsewhere), show it.
  useEffect(() => setSaved(undefined), [item.id, item.category, item.categorySource]);

  const category = saved?.category ?? item.category ?? OTHER;
  const source = saved?.source ?? item.categorySource ?? 'auto';
  const resetsTo = parseCategory(item.frontmatter.category) ? 'frontmatter' : 'automatic';

  async function change(next: CategoryId | null) {
    setPending(true);
    setError(undefined);
    try {
      const { item: updated } = await setItemCategory(item.id, next);
      if (updated?.category) setSaved({ category: updated.category, source: updated.categorySource ?? 'auto' });
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="category-control">
      <select
        className="category-select"
        aria-label="Category"
        value={category}
        disabled={pending}
        onChange={(event) => void change(event.target.value as CategoryId)}
      >
        {CATEGORIES.map((option) => (
          <option key={option.id} value={option.id}>
            {option.label}
          </option>
        ))}
      </select>
      <span className={`category-source category-source-${source}`}>{SOURCE_LABEL[source]}</span>
      {source === 'override' && (
        <button type="button" className="category-reset" disabled={pending} onClick={() => void change(null)}>
          Reset to {resetsTo}
        </button>
      )}
      {error && (
        <span className="error category-error" role="alert">
          {error}
        </span>
      )}
    </div>
  );
}
