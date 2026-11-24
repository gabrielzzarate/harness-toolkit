import { useEffect, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import { triggerSyntax } from '../core/catalog/trigger.js';
import type { CatalogItem, ItemScope, PluginOrigin } from '../core/catalog/types.js';
import { fetchItem, ItemNotFoundError } from './api.js';
import { CategoryControl } from './CategoryControl.js';
import { CopyButton } from './CopyButton.js';
import { FavoriteControl } from './FavoriteControl.js';
import { ItemUsageStats } from './ItemUsageStats.js';
import { useLiveVersion } from './live.js';
import { Markdown } from './Markdown.js';
import { TeamInstallSection } from './TeamMarketplace.js';
import { UsedInWorkflows, WorkflowDetail } from './Workflows.js';

export type ItemLoad =
  | { status: 'loading' }
  | { status: 'not-found' }
  | { status: 'error'; message: string }
  | { status: 'ready'; item: CatalogItem };

/**
 * Loads one item; refetches when the ID changes and on `catalog-changed`.
 * A live refetch keeps the current item on screen until the new one arrives.
 */
export function useItem(id: string): ItemLoad {
  const [load, setLoad] = useState<ItemLoad>({ status: 'loading' });
  const live = useLiveVersion('catalog-changed');
  const shownId = useRef<string>(undefined);

  useEffect(() => {
    const controller = new AbortController();
    if (shownId.current !== id) {
      shownId.current = id;
      setLoad({ status: 'loading' });
    }
    fetchItem(id, controller.signal)
      .then((item) => setLoad({ status: 'ready', item }))
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        if (err instanceof ItemNotFoundError) setLoad({ status: 'not-found' });
        else setLoad({ status: 'error', message: err instanceof Error ? err.message : String(err) });
      });
    return () => controller.abort();
  }, [id, live]);

  return load;
}

/** Route `/items/:id`. The ID is URL-encoded in the path; react-router decodes it. */
export function ItemDetailPage() {
  const id = useParams().id ?? '';
  const load = useItem(id);

  return (
    <div className="item-detail">
      <Link to="/catalog" className="back-link">
        ← Back to catalog
      </Link>
      {load.status === 'loading' && <p className="muted">Loading…</p>}
      {load.status === 'error' && <p className="error">{load.message}</p>}
      {load.status === 'not-found' && <NotFound id={id} />}
      {load.status === 'ready' &&
        (load.item.type === 'workflow' ? <WorkflowDetail item={load.item} /> : <ItemDetail item={load.item} />)}
    </div>
  );
}

function NotFound({ id }: { id: string }) {
  return (
    <section className="detail-empty">
      <h2>Item not found</h2>
      <p className="muted">
        Nothing in your catalog has the ID <code>{id}</code>. It may have been renamed or removed.
      </p>
    </section>
  );
}

const SCOPE_LABEL: Record<ItemScope, string> = {
  user: 'User config',
  plugin: 'Plugin',
  project: 'Project',
  team: 'Team marketplace',
  personal: 'Personal workflow',
};

function ItemDetail({ item }: { item: CatalogItem }) {
  const trigger = triggerSyntax(item);
  const frontmatter = Object.entries(item.frontmatter);

  return (
    <article className="detail">
      <header className="detail-header">
        <div className="detail-title">
          <h2>{item.displayName}</h2>
          <span className="badge">{item.type}</span>
        </div>
        {item.description && <p className="detail-description">{item.description}</p>}
        <FavoriteControl id={item.id} name={item.displayName} />
      </header>

      <TeamInstallSection item={item} />

      {trigger && (
        <section className="detail-trigger" aria-label="Trigger syntax">
          <div className="detail-trigger-row">
            <code>
              {trigger}
              {item.argumentHint && <span className="muted"> {item.argumentHint}</span>}
            </code>
            <CopyButton text={trigger} />
          </div>
          <p className="muted detail-hint">
            {item.type === 'agent'
              ? 'Mention the agent in a prompt to delegate to it.'
              : 'Type this in Claude Code.'}
            {item.team && !item.team.installed && ' Works once the plugin is installed.'}
          </p>
        </section>
      )}

      {item.warnings.length > 0 && (
        <section className="detail-warnings" role="alert">
          <h3>Parse warnings</h3>
          <ul>
            {item.warnings.map((warning) => (
              <li key={warning}>{warning}</li>
            ))}
          </ul>
        </section>
      )}

      <dl className="detail-meta">
        <dt>Origin</dt>
        <dd>
          {SCOPE_LABEL[item.scope]}
          {item.plugin && <PluginOriginDetail plugin={item.plugin} />}
          {item.project && (
            <>
              {' '}
              <code title={item.project.path}>{item.project.name}</code>
              <span className="muted"> ({item.project.path})</span>
            </>
          )}
        </dd>
        <dt>Category</dt>
        <dd>
          <CategoryControl item={item} />
        </dd>
        <dt>Source</dt>
        <dd>
          <code className="detail-path">{item.sourcePath}</code>
        </dd>
        <dt>ID</dt>
        <dd>
          <code className="detail-path">{item.id}</code>
        </dd>
      </dl>

      <ItemUsageStats item={item} />

      <UsedInWorkflows itemId={item.id} />

      {frontmatter.length > 0 && (
        <section>
          <h3 className="detail-section-title">Frontmatter</h3>
          <dl className="detail-meta">
            {frontmatter.map(([key, value]) => (
              <FrontmatterEntry key={key} name={key} value={value} />
            ))}
          </dl>
        </section>
      )}

      <section>
        <h3 className="detail-section-title">Contents</h3>
        {item.body.trim() ? (
          <Markdown source={item.body} />
        ) : (
          <p className="muted">This item has no body.</p>
        )}
      </section>
    </article>
  );
}

function FrontmatterEntry({ name, value }: { name: string; value: unknown }) {
  const isPrimitiveList =
    Array.isArray(value) && value.every((entry) => typeof entry !== 'object' || entry === null);
  let rendered: React.ReactNode;
  if (typeof value === 'string') rendered = value;
  else if (isPrimitiveList) rendered = value.map(String).join(', ');
  else if (value !== null && typeof value === 'object')
    rendered = <pre className="detail-json">{JSON.stringify(value, null, 2)}</pre>;
  else rendered = <code>{String(value)}</code>;

  return (
    <>
      <dt>{name}</dt>
      <dd>{rendered}</dd>
    </>
  );
}

/** `vercel` from `claude-plugins-official`, v0.50.0 (#8). */
function PluginOriginDetail({ plugin }: { plugin: PluginOrigin }) {
  return (
    <>
      {' '}
      <code>{plugin.name}</code>
      {plugin.marketplace && <> from {plugin.marketplace}</>}
      {plugin.version && <>, v{plugin.version}</>}
      {!plugin.enabled && <span className="muted"> (disabled in Claude Code settings)</span>}
    </>
  );
}
