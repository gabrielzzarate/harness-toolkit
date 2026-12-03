import { useCallback, useDeferredValue, useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router';
import { categoryLabel } from '../core/categories/categories.js';
import { triggerSyntax } from '../core/catalog/trigger.js';
import type { CatalogItem } from '../core/catalog/types.js';
import { buildSearchIndex, originLabel, search, type SearchResult } from '../core/search/search.js';
import { fetchCatalog } from './api.js';
import { useFavorites } from './favorites.js';
import { useLiveVersion } from './live.js';

/** Rendered results are capped so huge catalogs stay fast. */
const RESULT_LIMIT = 50;

export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.userAgent);
const MOD_LABEL = IS_MAC ? '⌘' : 'Ctrl+';

/** ⌘ on macOS, Ctrl elsewhere. */
function hasMod(event: KeyboardEvent | React.KeyboardEvent): boolean {
  return IS_MAC ? event.metaKey && !event.ctrlKey : event.ctrlKey && !event.metaKey;
}

type CatalogLoad =
  | { status: 'idle' | 'loading' }
  | { status: 'error'; message: string }
  | { status: 'ready'; items: CatalogItem[] };

/**
 * Global ⌘K / Ctrl+K command palette, plus the header button that opens it.
 *
 * Shortcuts while open:
 *   ↑ / ↓        move the highlight
 *   Enter        open the item's detail page
 *   ⌘D / Ctrl+D  favorite or unfavorite the highlighted item
 *   ⌘C / Ctrl+C  copy its trigger syntax (only when no search text is selected,
 *                so normal copy still works)
 *   Esc          close
 */
export function CommandPalette() {
  const [open, setOpen] = useState(false);

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if (event.key.toLowerCase() === 'k' && hasMod(event) && !event.shiftKey && !event.altKey) {
        event.preventDefault();
        setOpen((prev) => !prev);
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  return (
    <>
      <button
        type="button"
        className="palette-hint"
        onClick={() => setOpen(true)}
        aria-keyshortcuts={IS_MAC ? 'Meta+K' : 'Control+K'}
        aria-label="Open command palette"
        title="Search the catalog"
      >
        <span>Search</span>
        <kbd>{IS_MAC ? '⌘K' : 'Ctrl K'}</kbd>
      </button>
      {open && <PaletteDialog onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Keeps the last fetched catalog across openings; refetches each time the
 * palette opens and on `catalog-changed` while it's open.
 */
let cachedItems: CatalogItem[] | undefined;

function usePaletteCatalog(): CatalogLoad {
  const [load, setLoad] = useState<CatalogLoad>(
    cachedItems ? { status: 'ready', items: cachedItems } : { status: 'loading' },
  );
  const live = useLiveVersion('catalog-changed');
  useEffect(() => {
    const controller = new AbortController();
    fetchCatalog(controller.signal)
      .then((catalog) => {
        cachedItems = catalog.items;
        setLoad({ status: 'ready', items: catalog.items });
      })
      .catch((err: unknown) => {
        if (controller.signal.aborted || cachedItems) return;
        setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [live]);
  return load;
}

function PaletteDialog({ onClose }: { onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);
  const listboxId = useId();
  const optionIdPrefix = useId();
  const navigate = useNavigate();
  const favorites = useFavorites();
  const load = usePaletteCatalog();

  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeId, setActiveId] = useState<string>();
  const [status, setStatus] = useState<string>();

  // Open as a modal (top layer, inert background, native focus containment) and restore focus on close.
  useEffect(() => {
    const dialog = dialogRef.current!;
    const previouslyFocused = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    dialog.showModal();
    inputRef.current?.focus();
    return () => {
      if (dialog.open) dialog.close();
      if (previouslyFocused?.isConnected) previouslyFocused.focus();
    };
  }, []);

  useEffect(() => {
    if (!status) return;
    const timer = setTimeout(() => setStatus(undefined), 1500);
    return () => clearTimeout(timer);
  }, [status]);

  const items = load.status === 'ready' ? load.items : undefined;
  const index = useMemo(() => (items ? buildSearchIndex(items) : undefined), [items]);

  // Order favorites by the set at open time, so favoriting with ⌘D doesn't reshuffle the list under you.
  const favoritesAtOpen = useRef<ReadonlySet<string>>(undefined);
  if (!favoritesAtOpen.current && favorites.load.status === 'ready') {
    favoritesAtOpen.current = new Set(favorites.load.dashboard.favoriteIds);
  }
  const favoriteOrder = favoritesAtOpen.current;

  const { results, total } = useMemo(
    () =>
      index
        ? search(index, deferredQuery, { favoriteIds: favoriteOrder, limit: RESULT_LIMIT })
        : { results: [] as SearchResult<CatalogItem>[], total: 0 },
    [index, deferredQuery, favoriteOrder],
  );

  // A new query highlights the top result; otherwise the highlight follows its item.
  useEffect(() => setActiveId(undefined), [deferredQuery]);
  const activeIndex = Math.max(
    0,
    results.findIndex((r) => r.item.id === activeId),
  );
  const active = results[activeIndex];

  useEffect(() => {
    const option = listRef.current?.querySelector<HTMLElement>(`[data-index="${activeIndex}"]`);
    option?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, results]);

  const openItem = useCallback(
    (item: CatalogItem) => {
      onClose();
      void navigate(`/items/${encodeURIComponent(item.id)}`);
    },
    [navigate, onClose],
  );

  function toggleFavorite(item: CatalogItem) {
    if (favorites.isPending(item.id)) return;
    const wasFavorite = favorites.isFavorite(item.id);
    void favorites.toggle(item.id);
    setStatus(wasFavorite ? `Removed ${item.displayName} from the dashboard` : `Added ${item.displayName} to the dashboard`);
  }

  async function copyTrigger(item: CatalogItem) {
    const trigger = triggerSyntax(item);
    if (!trigger) {
      setStatus(`${item.displayName} has no trigger to copy`);
      return;
    }
    try {
      await navigator.clipboard.writeText(trigger);
      setStatus(`Copied ${trigger}`);
    } catch {
      setStatus('Copy failed');
    }
  }

  function move(delta: number) {
    if (results.length === 0) return;
    const next = (activeIndex + delta + results.length) % results.length;
    setActiveId(results[next]!.item.id);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      move(event.key === 'ArrowDown' ? 1 : -1);
    } else if (event.key === 'Enter' && !event.nativeEvent.isComposing) {
      event.preventDefault();
      if (active) openItem(active.item);
    } else if (event.key === 'Tab') {
      // The search box is the only focusable control; keep focus in it.
      event.preventDefault();
    } else if (hasMod(event) && event.key.toLowerCase() === 'd') {
      event.preventDefault();
      if (active) toggleFavorite(active.item);
    } else if (hasMod(event) && event.key.toLowerCase() === 'c') {
      const input = event.currentTarget;
      const hasSelection = input.selectionStart !== input.selectionEnd;
      if (hasSelection || !active) return; // normal copy of the selected search text
      event.preventDefault();
      void copyTrigger(active.item);
    }
  }

  return (
    <dialog
      ref={dialogRef}
      className="palette"
      aria-label="Command palette"
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onClose={onClose}
      // A click on the dialog element itself (not its panel) is a click on the backdrop.
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
    >
      <div className="palette-panel">
        <input
          ref={inputRef}
          className="palette-input"
          type="text"
          role="combobox"
          aria-expanded="true"
          aria-controls={listboxId}
          aria-autocomplete="list"
          aria-activedescendant={active ? `${optionIdPrefix}-${activeIndex}` : undefined}
          aria-label="Search skills, commands, and agents"
          placeholder="Search skills, commands, and agents…"
          autoComplete="off"
          spellCheck={false}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={onKeyDown}
        />
        <ul ref={listRef} id={listboxId} role="listbox" aria-label="Results" className="palette-results">
          {results.map((result, i) => (
            <PaletteOption
              key={result.item.id}
              id={`${optionIdPrefix}-${i}`}
              index={i}
              result={result}
              selected={i === activeIndex}
              favorite={favorites.isFavorite(result.item.id)}
              onHover={() => setActiveId(result.item.id)}
              onPick={() => openItem(result.item)}
            />
          ))}
        </ul>
        <PaletteMessage load={load} query={deferredQuery} shown={results.length} total={total} />
        <footer className="palette-footer">
          <span className="palette-keys">
            <Key>↑↓</Key> navigate <Key>↵</Key> open <Key>{MOD_LABEL}D</Key> favorite <Key>{MOD_LABEL}C</Key> copy
            trigger <Key>esc</Key> close
          </span>
          <span className="palette-status" role="status">
            {status}
          </span>
        </footer>
      </div>
    </dialog>
  );
}

function Key({ children }: { children: ReactNode }) {
  return <kbd className="palette-key">{children}</kbd>;
}

function PaletteMessage({
  load,
  query,
  shown,
  total,
}: {
  load: CatalogLoad;
  query: string;
  shown: number;
  total: number;
}) {
  let text: string | undefined;
  if (load.status === 'loading' || load.status === 'idle') text = 'Loading catalog…';
  else if (load.status === 'error') text = load.message;
  else if (total === 0) text = query.trim() ? `No matches for “${query.trim()}”` : 'The catalog is empty.';
  else if (total > shown) text = `Showing ${shown} of ${total}. Keep typing to narrow it down.`;
  if (!text) return null;
  return <p className={load.status === 'error' ? 'palette-message error' : 'palette-message muted'}>{text}</p>;
}

function PaletteOption({
  id,
  index,
  result,
  selected,
  favorite,
  onHover,
  onPick,
}: {
  id: string;
  index: number;
  result: SearchResult<CatalogItem>;
  selected: boolean;
  favorite: boolean;
  onHover: () => void;
  onPick: () => void;
}) {
  const { item, nameMatch } = result;
  const trigger = triggerSyntax(item);
  const primary = trigger ?? item.displayName;
  // Offset of the invocation name inside the trigger text, for highlighting.
  const primaryOffset = trigger ? trigger.length - item.invocationName.length : 0;
  const primaryPositions =
    nameMatch?.field === 'invocationName' && trigger
      ? nameMatch.positions.map((p) => p + primaryOffset)
      : nameMatch?.field === 'displayName' && !trigger
        ? nameMatch.positions
        : undefined;
  const showDisplayName = item.displayName !== item.invocationName && trigger !== undefined;

  return (
    <li
      id={id}
      data-index={index}
      role="option"
      aria-selected={selected}
      className="palette-option"
      // Keep focus in the search box when clicking a result.
      onMouseDown={(event) => event.preventDefault()}
      onMouseMove={selected ? undefined : onHover}
      onClick={onPick}
    >
      <span className="palette-star">
        {favorite && (
          <>
            <span aria-hidden="true">★</span>
            <span className="visually-hidden">Favorite</span>
          </>
        )}
      </span>
      <span className="palette-main">
        <span className="palette-name-row">
          <span className="palette-trigger">
            <Highlight text={primary} positions={primaryPositions} />
          </span>
          {showDisplayName && (
            <span className="palette-display-name muted">
              <Highlight text={item.displayName} positions={nameMatch?.field === 'displayName' ? nameMatch.positions : undefined} />
            </span>
          )}
        </span>
        {item.description && <span className="palette-description muted">{item.description}</span>}
      </span>
      <span className="palette-meta">
        <span className="palette-meta-row">
          {item.category && <span className="palette-category muted">{categoryLabel(item.category)}</span>}
          <span className="badge">{item.type}</span>
        </span>
        <span className="palette-origin muted">{originLabel(item)}</span>
      </span>
    </li>
  );
}

/** Renders `text` with the characters at `positions` wrapped in <mark>. */
function Highlight({ text, positions }: { text: string; positions?: number[] }) {
  if (!positions || positions.length === 0) return <>{text}</>;
  const marked = new Set(positions);
  const parts: ReactNode[] = [];
  let run = '';
  let runMarked = false;
  const flush = (key: number) => {
    if (!run) return;
    parts.push(runMarked ? <mark key={key}>{run}</mark> : run);
    run = '';
  };
  for (let i = 0; i < text.length; i++) {
    const isMarked = marked.has(i);
    if (isMarked !== runMarked) {
      flush(i);
      runMarked = isMarked;
    }
    run += text[i];
  }
  flush(text.length);
  return <>{parts}</>;
}
