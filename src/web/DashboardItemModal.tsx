import { useEffect, useRef, useState, type ReactNode } from 'react';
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
import { absoluteTime, relativeTime, uses, type UsageLoad } from './usage.js';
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

  function open(id: string) {
    const next = new URLSearchParams(params);
    next.set(PARAM, id);
    setParams(next, { state: { itemModal: true } satisfies ModalState });
  }

  function close() {
    if ((location.state as ModalState | null)?.itemModal) {
      void navigate(-1);
      return;
    }
    const next = new URLSearchParams(params);
    next.delete(PARAM);
    setParams(next, { replace: true });
  }

  return { openId, open, close };
}

/** The modal for whichever dashboard card `?item=` names. Renders nothing when that ID isn't on the dashboard. */
export function DashboardItemModal({ dashboard, usage }: { dashboard: Dashboard; usage: UsageLoad }) {
  const { openId, close } = useItemModal();
  const card = openId ? dashboard.sections.flatMap((s) => s.cards).find((c) => c.id === openId) : undefined;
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

/**
 * A native modal `<dialog>`: focus stays inside, Escape closes, and so does
 * a click on the backdrop.
 */
function Modal({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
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
      onClick={(event) => {
        // The dialog has no padding, so a click on the dialog itself is on the backdrop.
        if (event.target === ref.current) onClose();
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
        {card.source && <span className="muted">from {card.source}</span>}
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
        <div>
          <div className="item-modal-trigger">
            <code>
              {trigger}
              {item.argumentHint && <span className="muted"> {item.argumentHint}</span>}
            </code>
            <CopyButton text={trigger} />
          </div>
          <p className="muted item-modal-hint">
            {item.type === 'agent' ? 'Mention the agent in a prompt to delegate to it.' : 'Type this in Claude Code.'}
          </p>
        </div>
      )}
      <div className="item-modal-columns">
        {tracked && (
          <section aria-labelledby="item-modal-usage">
            <h3 id="item-modal-usage" className="detail-section-title">
              Usage
            </h3>
            <UsageFigures item={item} usage={usage} />
          </section>
        )}
        <section aria-labelledby="item-modal-dates">
          <h3 id="item-modal-dates" className="detail-section-title">
            Dates
          </h3>
          <Dates item={item} card={card} />
        </section>
      </div>
      <BodyToggle item={item} label="instructions" />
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
      <BodyToggle item={item} label="when to use it" />
    </>
  );
}

function UsageFigures({ item, usage }: { item: CatalogItem; usage: UsageLoad }) {
  if (usage.status === 'loading') return <p className="muted">Loading usage…</p>;
  if (usage.status === 'error') return <p className="error">{usage.message}</p>;
  const stats: ItemUsage | undefined = usage.usage.items.find((u) => u.itemId === item.id);
  if (!stats) {
    return <p className="muted">Never {item.type === 'agent' ? 'mentioned' : 'invoked'} in your prompt history.</p>;
  }
  return (
    <dl className="item-modal-figures">
      <div>
        <dt>Uses</dt>
        <dd>{stats.count}</dd>
      </div>
      <div>
        <dt>Last used</dt>
        <dd>
          {stats.lastUsedAt === undefined ? (
            <span className="muted">Unknown</span>
          ) : (
            <time dateTime={new Date(stats.lastUsedAt).toISOString()} title={absoluteTime(stats.lastUsedAt)}>
              {relativeTime(stats.lastUsedAt)}
            </time>
          )}
        </dd>
      </div>
      <div>
        <dt>Projects</dt>
        <dd>{stats.projects.length}</dd>
      </div>
    </dl>
  );
}

function Dates({ item, card }: { item: CatalogItem; card: DashboardCard }) {
  const plugin = item.plugin;
  const rows: [string, ReactNode][] = [];
  if (card.favoritedAt) rows.push(['Favorited', <When iso={card.favoritedAt} />]);
  if (plugin?.installedAt) rows.push(['Plugin installed', <When iso={plugin.installedAt} />]);
  if (plugin?.lastUpdated && plugin.lastUpdated !== plugin.installedAt) {
    rows.push(['Plugin updated', <When iso={plugin.lastUpdated} />]);
  }
  if (plugin?.version) rows.push(['Version', plugin.version]);
  if (plugin?.marketplace === 'claude.ai') rows.push(['Source', 'Synced from claude.ai']);
  if (rows.length === 0) return <p className="muted">No dates recorded.</p>;

  return (
    <dl className="item-modal-dates">
      {rows.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

const DATE_FORMAT = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' });

/** A date with its relative age, and the full time on hover. */
function When({ iso }: { iso: string }) {
  const time = Date.parse(iso);
  if (Number.isNaN(time)) return <span className="muted">Unknown</span>;
  return (
    <time dateTime={new Date(time).toISOString()} title={absoluteTime(time)}>
      {DATE_FORMAT.format(time)} <span className="muted">({relativeTime(time)})</span>
    </time>
  );
}

/** The item's markdown body, collapsed behind a toggle. */
function BodyToggle({ item, label }: { item: CatalogItem; label: string }) {
  const [shown, setShown] = useState(false);
  const body = item.body.trim();
  if (!body) return null;
  const lines = body.split('\n').length;

  return (
    <section className="item-modal-instructions">
      <button
        type="button"
        className="section-action"
        aria-expanded={shown}
        aria-controls="item-modal-body"
        onClick={() => setShown(!shown)}
      >
        {shown ? `Hide ${label}` : `Show ${label}`}
      </button>
      <span className="muted item-modal-lines">
        {lines} line{lines === 1 ? '' : 's'}
      </span>
      {shown && (
        <div id="item-modal-body" className="item-modal-markdown">
          <Markdown source={item.body} />
        </div>
      )}
      <p className="item-modal-path">{item.sourcePath}</p>
    </section>
  );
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
      {card.favoritedAt && (
        <dl className="item-modal-dates">
          <div>
            <dt>Favorited</dt>
            <dd>
              <When iso={card.favoritedAt} />
            </dd>
          </div>
        </dl>
      )}
      <ModalActions card={card} onClose={onClose} />
    </>
  );
}

/** A card footer's usage line: `Never used`, or `3 uses, last 2 days ago`. */
export function usageLine(card: DashboardCard, usage: UsageLoad): string | undefined {
  if (card.type === 'workflow' || card.scope === 'team' || card.scope === 'personal') return undefined;
  if (usage.status !== 'ready') return undefined;
  const stats = usage.usage.items.find((u) => u.itemId === card.id);
  if (!stats) return 'Never used';
  if (stats.lastUsedAt === undefined) return uses(stats.count);
  return `${uses(stats.count)}, last ${relativeTime(stats.lastUsedAt)}`;
}
