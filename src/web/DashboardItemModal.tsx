import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { categoryLabel } from '../core/categories/categories.js';
import { triggerSyntax } from '../core/catalog/trigger.js';
import type { CatalogItem } from '../core/catalog/types.js';
import type { DashboardCard, Dashboard } from '../core/dashboard/resolver.js';
import type { ItemUsage } from '../core/history/types.js';
import { CopyButton } from './CopyButton.js';
import { useFavorites } from './favorites.js';
import { useItem } from './ItemDetailPage.js';
import { Markdown } from './Markdown.js';
import { TeamInstallSection } from './TeamMarketplace.js';
import { absoluteTime, relativeTime, type UsageLoad } from './usage.js';
import { itemPath, stepCountLabel, WorkflowStepRow } from './Workflows.js';

/** The URL search param holding the ID of the item whose details are open. */
const PARAM = 'item';

/** Set on the history entry an in-app click pushes, so closing can go back instead of pushing again. */
interface ModalState {
  itemModal?: boolean;
}

/**
 * The dashboard's details modal state, kept in the URL (`?item=<id>`) so a
 * reload keeps it open, Back closes it, and it can be linked to.
 */
export function useItemModal() {
  const [params, setParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const openId = params.get(PARAM);
  // Set once a close is under way, so a second close before the URL updates
  // (a double click, Escape twice) doesn't go back a second history entry.
  const closing = useRef(false);

  useEffect(() => {
    closing.current = false;
  }, [openId]);

  function open(id: string) {
    if (openId === id) return;
    const next = new URLSearchParams(params);
    next.set(PARAM, id);
    setParams(next, { state: { itemModal: true } satisfies ModalState });
  }

  function close() {
    if (!openId || closing.current) return;
    closing.current = true;
    if ((location.state as ModalState | null)?.itemModal) {
      void navigate(-1);
      return;
    }
    clear();
  }

  /** Drops `?item=` from the URL without adding a history entry. */
  function clear() {
    const next = new URLSearchParams(params);
    next.delete(PARAM);
    setParams(next, { replace: true });
  }

  return { openId, open, close, clear };
}

/** The modal for whichever dashboard card `?item=` names. Renders nothing when that ID isn't on the dashboard. */
export function DashboardItemModal({ dashboard, usage }: { dashboard: Dashboard; usage: UsageLoad }) {
  const { openId, close, clear } = useItemModal();
  const card = openId ? dashboard.sections.flatMap((s) => s.cards).find((c) => c.id === openId) : undefined;
  const stale = openId !== null && !card;

  // An `?item=` for something not on the dashboard (removed in another tab, or
  // a stale link) is dropped, so it can't pop the modal open if it comes back.
  useEffect(() => {
    if (stale) clear();
  }, [stale]);

  if (!card) return null;

  return (
    <Modal key={card.id} label={card.displayName} onClose={close}>
      {card.missing ? (
        <GhostDetails card={card} onClose={close} />
      ) : (
        <LoadedDetails card={card} usage={usage} onClose={close} />
      )}
    </Modal>
  );
}

/** How long after opening a backdrop click is ignored, so the second click of a double click doesn't close it. */
const OPEN_GRACE_MS = 500;

/**
 * A native modal `<dialog>`: focus stays inside, Escape closes, and so does
 * a click on the backdrop. Closing returns focus to whatever opened it.
 */
function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const openedAt = useRef(0);
  const pressedBackdrop = useRef(false);

  // A layout effect, so the cleanup closes the dialog while it's still in the
  // DOM: closing a removed dialog skips the browser's focus restore.
  useLayoutEffect(() => {
    const dialog = ref.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    if (dialog && !dialog.open) dialog.showModal();
    openedAt.current = performance.now();
    return () => {
      dialog?.close();
      if (opener?.isConnected && document.activeElement !== opener) opener.focus();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      className="item-modal"
      aria-label={`Details for ${label}`}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
      onMouseDown={(event) => {
        pressedBackdrop.current = event.target === ref.current;
      }}
      onClick={(event) => {
        // The dialog has no padding, so a click on the dialog itself is on the
        // backdrop. Both the press and the release must be there: a text
        // selection dragged out of the box also ends on the dialog.
        const onBackdrop = event.target === ref.current && pressedBackdrop.current;
        pressedBackdrop.current = false;
        if (onBackdrop && performance.now() - openedAt.current > OPEN_GRACE_MS) onClose();
      }}
    >
      <div className="item-modal-body">{children}</div>
    </dialog>
  );
}

function ModalHeader({ card, onClose, children }: { card: DashboardCard; onClose: () => void; children?: ReactNode }) {
  return (
    <header className="item-modal-header">
      <div className="item-modal-heading">
        <h2>{card.displayName}</h2>
        <div className="item-modal-meta">
          <span className="badge">{card.type}</span>
          {children}
        </div>
      </div>
      <button type="button" className="item-modal-close" aria-label="Close details" onClick={onClose}>
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        >
          <path d="M6 6l12 12M18 6L6 18" />
        </svg>
      </button>
    </header>
  );
}

function LoadedDetails({ card, usage, onClose }: { card: DashboardCard; usage: UsageLoad; onClose: () => void }) {
  const load = useItem(card.id);

  return (
    <>
      <ModalHeader card={card} onClose={onClose}>
        {card.category && <span className="category-tag">{categoryLabel(card.category)}</span>}
      </ModalHeader>
      {load.status === 'loading' && <p className="muted">Loading…</p>}
      {load.status === 'error' && <p className="error">{load.message}</p>}
      {load.status === 'not-found' && <p className="muted">This item is no longer in your catalog.</p>}
      {load.status === 'ready' &&
        (load.item.type === 'workflow' ? (
          <WorkflowDetails item={load.item} />
        ) : (
          <ItemDetails item={load.item} card={card} usage={usage} />
        ))}
      <ModalActions card={card} onClose={onClose} />
    </>
  );
}

function ItemDetails({ item, card, usage }: { item: CatalogItem; card: DashboardCard; usage: UsageLoad }) {
  const trigger = triggerSyntax(item);
  const tracked = item.scope !== 'team' && item.scope !== 'personal';

  return (
    <>
      {item.description && <p className="item-modal-description">{item.description}</p>}
      {item.team && !item.team.installed && <TeamInstallSection item={item} />}
      {trigger && (
        <div className="item-modal-trigger">
          <code>
            {trigger}
            {item.argumentHint && <span className="muted"> {item.argumentHint}</span>}
          </code>
          <CopyButton text={trigger} />
        </div>
      )}
      <Stats rows={[...(tracked ? usageRows(item, usage) : []), ...dateRows(item, card)]} />
      <BodyToggle item={item} label="Instructions" />
      <FilePath item={item} />
    </>
  );
}

function WorkflowDetails({ item }: { item: CatalogItem }) {
  const steps = item.workflow?.steps ?? [];
  return (
    <>
      {item.description && <p className="item-modal-description">{item.description}</p>}
      <section aria-labelledby="item-modal-steps">
        <h3 id="item-modal-steps" className="detail-section-title">
          {stepCountLabel(steps.length)}
        </h3>
        {steps.length === 0 ? (
          <p className="muted">This workflow lists no steps.</p>
        ) : (
          <ol className="workflow-steps">
            {steps.map((step, index) => (
              <WorkflowStepRow key={index} step={step} number={index + 1} />
            ))}
          </ol>
        )}
      </section>
      <BodyToggle item={item} label="When to use it" />
      <FilePath item={item} />
    </>
  );
}

type Row = [label: string, value: ReactNode];

/**
 * Usage and dates as a row of small labeled figures, so each answer can be
 * read at a glance. Wraps onto more rows in a narrow window.
 */
function Stats({ rows }: { rows: Row[] }) {
  if (rows.length === 0) return null;
  return (
    <dl className="item-modal-stats" aria-label="Details">
      {rows.map(([name, value]) => (
        <div key={name} className="item-modal-stat">
          <dt>{name}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function usageRows(item: CatalogItem, usage: UsageLoad): Row[] {
  if (usage.status === 'loading') return [['Uses', <span className="muted">…</span>]];
  if (usage.status === 'error') return [['Uses', <span className="error">{usage.message}</span>]];
  const stats: ItemUsage | undefined = usage.usage.items.find((u) => u.itemId === item.id);
  if (!stats) return [['Uses', '0'], ['Last used', <span className="muted">Never</span>]];
  return [
    ['Uses', String(stats.count)],
    ['Projects', String(stats.projects.length)],
    [
      'Last used',
      stats.lastUsedAt === undefined ? (
        <span className="muted">Unknown</span>
      ) : (
        <time dateTime={new Date(stats.lastUsedAt).toISOString()} title={absoluteTime(stats.lastUsedAt)}>
          {relativeTime(stats.lastUsedAt)}
        </time>
      ),
    ],
  ];
}

function dateRows(item: CatalogItem, card: DashboardCard): Row[] {
  const plugin = item.plugin;
  const rows: Row[] = [];
  if (card.favoritedAt) rows.push(['Favorited', <When iso={card.favoritedAt} />]);
  if (plugin?.installedAt) rows.push(['Installed', <When iso={plugin.installedAt} />]);
  if (plugin?.lastUpdated && plugin.lastUpdated !== plugin.installedAt) {
    rows.push(['Updated', <When iso={plugin.lastUpdated} />]);
  }
  if (plugin?.version) rows.push(['Version', plugin.version]);
  if (plugin?.marketplace === 'claude.ai') rows.push(['Source', 'Synced from claude.ai']);
  return rows;
}

/** The file the item is defined in, with the home folder shortened to `~` and the full path on hover. */
function FilePath({ item }: { item: CatalogItem }) {
  if (!item.sourcePath) return null;
  const short = item.sourcePath.replace(/^\/(?:Users|home)\/[^/]+(?=\/)/, '~');
  return (
    <p className="item-modal-path">
      <span className="item-modal-path-label">Source file</span>
      <code title={item.sourcePath}>{short}</code>
    </p>
  );
}

/** How long ago, with the date and time on hover. */
function When({ iso }: { iso: string }) {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return <span className="muted">Unknown</span>;
  return (
    <time dateTime={new Date(time).toISOString()} title={absoluteTime(time)}>
      {relativeTime(time)}
    </time>
  );
}

/**
 * The item's instructions: the first paragraph (skipping headings), then
 * "Show more" for the rest. A short body that is just that paragraph shows
 * in full with no button.
 */
function BodyToggle({ item, label }: { item: CatalogItem; label: string }) {
  const [expanded, setExpanded] = useState(false);
  const body = item.body.trim();
  if (!body) return null;
  const { preview, hasMore } = firstParagraph(body);

  return (
    <section className="item-modal-instructions" aria-labelledby="item-modal-instructions-title">
      <h3 id="item-modal-instructions-title" className="detail-section-title">
        {label}
      </h3>
      <div id="item-modal-body" className={expanded ? 'item-modal-markdown' : 'item-modal-markdown is-preview'}>
        <Markdown source={expanded ? body : preview} />
      </div>
      {hasMore && (
        <button
          type="button"
          className="item-modal-more"
          aria-expanded={expanded}
          aria-controls="item-modal-body"
          onClick={() => setExpanded(!expanded)}
        >
          {expanded ? 'Show less' : 'Show more'}
        </button>
      )}
    </section>
  );
}

/** Splits markdown into its first non-heading paragraph and whether anything else follows. */
export function firstParagraph(body: string): { preview: string; hasMore: boolean } {
  const blocks = body
    .split(/\n\s*\n/)
    .map((block) => block.trim())
    .filter(Boolean);
  const index = blocks.findIndex((block) => !/^#{1,6}\s/.test(block));
  const preview = blocks[index === -1 ? 0 : index] ?? '';
  return { preview, hasMore: blocks.length > 1 };
}

function ModalActions({ card, onClose }: { card: DashboardCard; onClose: () => void }) {
  const { toggle, isPending } = useFavorites();
  return (
    <footer className="item-modal-actions">
      {!card.missing && (
        <Link to={itemPath(card.id)} className="section-action">
          Open full page
        </Link>
      )}
      <button
        type="button"
        className="section-action danger item-modal-remove"
        disabled={isPending(card.id)}
        onClick={() => {
          void toggle(card.id);
          onClose();
        }}
      >
        Remove from dashboard
      </button>
    </footer>
  );
}

/** A favorite that's no longer in the catalog: what's known about it and how to get it back. */
function GhostDetails({ card, onClose }: { card: DashboardCard; onClose: () => void }) {
  const info = card.unavailable;
  return (
    <>
      <ModalHeader card={card} onClose={onClose}>
        <span className="badge badge-unavailable">Unavailable</span>
        {info?.origin && <span className="muted">{info.origin}</span>}
      </ModalHeader>
      {card.description && <p className="item-modal-description muted">{card.description}</p>}
      <p className="item-modal-hint-text">{info?.hint ?? 'This item is no longer in your catalog.'}</p>
      {info?.command && (
        <div className="item-modal-trigger">
          <code>{info.command}</code>
          <CopyButton text={info.command} />
        </div>
      )}
      {card.favoritedAt && <Stats rows={[['Favorited', <When iso={card.favoritedAt} />]]} />}
      <ModalActions card={card} onClose={onClose} />
    </>
  );
}
