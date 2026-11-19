import type { ReactNode } from 'react';
import { Link } from 'react-router';
import { triggerSyntax } from '../core/catalog/trigger.js';
import type { CatalogItem, ItemType } from '../core/catalog/types.js';
import type { UsageResponse } from '../core/history/types.js';
import { StarButton } from './StarButton.js';
import { useCatalog } from './useCatalog.js';
import { absoluteTime, relativeTime, useUsage, uses } from './usage.js';

const TOP = 15;
const PROJECT_TOP = 8;

/** Route `/usage` (#10): most used, recently used, per-project, and never-used items. */
export function UsagePage() {
  const usage = useUsage();
  const catalog = useCatalog();

  if (usage.status === 'error') return <p className="error">{usage.message}</p>;
  if (catalog.status === 'error') return <p className="error">{catalog.message}</p>;
  if (usage.status === 'loading' || catalog.status === 'loading') return <p className="muted">Loading usage…</p>;

  const byId = new Map(catalog.catalog.items.map((item) => [item.id, item]));
  return <Usage usage={usage.usage} byId={byId} />;
}

function Usage({ usage, byId }: { usage: UsageResponse; byId: Map<string, CatalogItem> }) {
  const items = usage.items.filter((u) => byId.has(u.itemId));
  const counts = new Map(items.map((u) => [u.itemId, u]));
  const total = items.reduce((sum, u) => sum + u.count, 0);
  const max = items[0]?.count ?? 1;
  const neverUsed = usage.neverUsed.flatMap((id) => byId.get(id) ?? []);

  return (
    <div className="usage-page">
      <header className="usage-header">
        <h2>Usage</h2>
        <p className="muted">
          {uses(total)} of {items.length} item{items.length === 1 ? '' : 's'} across {usage.projects.length} project
          {usage.projects.length === 1 ? '' : 's'}, from {usage.promptCount} prompts in your history.{' '}
          {usage.unmatched > 0 && (
            <>
              {usage.unmatched} slash command{usage.unmatched === 1 ? '' : 's'} didn’t match a catalog item
              (built-ins like <code>/clear</code>, or items no longer installed).
            </>
          )}
        </p>
        <p className="muted usage-privacy">Computed on the fly from your prompt history. Nothing is stored.</p>
      </header>

      {items.length === 0 ? (
        <p className="muted">
          None of your catalog items appear in your prompt history yet. Use one with <code>/name</code> in Claude
          Code and it shows up here.
        </p>
      ) : (
        <div className="usage-columns">
          <UsageList title="Most used">
            {items.slice(0, TOP).map((u) => (
              <UsageRow key={u.itemId} item={byId.get(u.itemId)!}>
                <span className="usage-bar" aria-hidden="true">
                  <span style={{ width: `${(u.count / max) * 100}%` }} />
                </span>
                <span className="usage-count">{u.count}</span>
              </UsageRow>
            ))}
          </UsageList>
          <UsageList title="Recently used">
            {usage.recentlyUsed
              .filter((id) => byId.has(id))
              .slice(0, TOP)
              .map((id) => {
                const last = counts.get(id)?.lastUsedAt;
                return (
                  <UsageRow key={id} item={byId.get(id)!}>
                    <span className="muted usage-when" title={last !== undefined ? absoluteTime(last) : undefined}>
                      {last !== undefined ? relativeTime(last) : 'unknown'}
                    </span>
                  </UsageRow>
                );
              })}
          </UsageList>
        </div>
      )}

      {usage.projects.length > 0 && (
        <section className="usage-section" aria-labelledby="usage-projects">
          <h3 id="usage-projects" className="detail-section-title">
            By project
          </h3>
          <ul className="usage-projects">
            {usage.projects.map((project) => {
              const used = project.items.filter((u) => byId.has(u.itemId));
              return (
                <li key={project.path} className="card usage-project">
                  <header className="usage-project-header">
                    <h4 title={project.path}>{project.name}</h4>
                    <span className="muted">
                      {uses(project.count)}
                      {project.lastUsedAt !== undefined && (
                        <span title={absoluteTime(project.lastUsedAt)}> · {relativeTime(project.lastUsedAt)}</span>
                      )}
                    </span>
                  </header>
                  <ul className="usage-project-items">
                    {used.slice(0, PROJECT_TOP).map((u) => {
                      const item = byId.get(u.itemId)!;
                      return (
                        <li key={u.itemId}>
                          <Link to={itemPath(item)}>{label(item)}</Link>
                          <span className="usage-count">{u.count}</span>
                        </li>
                      );
                    })}
                  </ul>
                  {used.length > PROJECT_TOP && <p className="muted">and {used.length - PROJECT_TOP} more</p>}
                </li>
              );
            })}
          </ul>
        </section>
      )}

      <section className="usage-section">
        <details className="usage-never">
          <summary>
            <h3 className="detail-section-title">Never used ({neverUsed.length})</h3>
          </summary>
          {neverUsed.length === 0 ? (
            <p className="muted">You’ve used everything in your catalog at least once.</p>
          ) : (
            <NeverUsed items={neverUsed} />
          )}
        </details>
      </section>
    </div>
  );
}

const TYPE_HEADINGS: [ItemType, string][] = [
  ['skill', 'Skills'],
  ['command', 'Commands'],
  ['agent', 'Agents'],
];

function NeverUsed({ items }: { items: CatalogItem[] }) {
  return (
    <div className="usage-never-groups">
      {TYPE_HEADINGS.map(([type, heading]) => {
        const ofType = items.filter((item) => item.type === type);
        if (ofType.length === 0) return null;
        return (
          <div key={type}>
            <h4 className="usage-never-heading">
              {heading} <span className="muted">{ofType.length}</span>
            </h4>
            <ul className="usage-never-list">
              {ofType.map((item) => (
                <li key={item.id}>
                  <Link to={itemPath(item)}>{label(item)}</Link>
                  <Origin item={item} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function UsageList({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="usage-section">
      <h3 className="detail-section-title">{title}</h3>
      <ol className="usage-list">{children}</ol>
    </section>
  );
}

function UsageRow({ item, children }: { item: CatalogItem; children: ReactNode }) {
  return (
    <li className="usage-row">
      <span className="usage-row-name">
        <Link to={itemPath(item)}>{label(item)}</Link>
        <Origin item={item} />
      </span>
      {children}
      <StarButton id={item.id} name={item.displayName} />
    </li>
  );
}

/** A project item's project; plugin items already carry their namespace in the trigger. */
function Origin({ item }: { item: CatalogItem }) {
  if (!item.project) return null;
  return (
    <span className="usage-origin muted" title={item.project.path}>
      {item.project.name}
    </span>
  );
}

function label(item: CatalogItem): string {
  return triggerSyntax(item) ?? item.displayName;
}

function itemPath(item: CatalogItem): string {
  return `/items/${encodeURIComponent(item.id)}`;
}
