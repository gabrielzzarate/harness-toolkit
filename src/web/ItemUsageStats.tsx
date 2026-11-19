import { Link } from 'react-router';
import type { CatalogItem } from '../core/catalog/types.js';
import type { ItemUsage } from '../core/history/types.js';
import { absoluteTime, relativeTime, useUsage } from './usage.js';

/**
 * An item's usage from prompt history (#10): how often, how recently, and in
 * which projects. Renders nothing for items that can't be invoked.
 */
export function ItemUsageStats({ item }: { item: CatalogItem }) {
  const load = useUsage();
  if (item.type === 'workflow' || item.scope === 'team' || item.scope === 'personal') return null;

  return (
    <section className="usage-stats" aria-labelledby="usage-stats-title">
      <h3 id="usage-stats-title" className="detail-section-title">
        Usage
      </h3>
      {load.status === 'loading' && <p className="muted">Loading usage…</p>}
      {load.status === 'error' && <p className="error">{load.message}</p>}
      {load.status === 'ready' && <Stats item={item} usage={load.usage.items.find((u) => u.itemId === item.id)} />}
    </section>
  );
}

function Stats({ item, usage }: { item: CatalogItem; usage: ItemUsage | undefined }) {
  const how = item.type === 'agent' ? 'mentioned' : 'invoked';
  if (!usage) {
    return (
      <p className="muted">
        Never {how} in your prompt history. <Link to="/usage">See all usage</Link>
      </p>
    );
  }

  const inProjects = usage.projects.reduce((sum, project) => sum + project.count, 0);
  const elsewhere = usage.count - inProjects;
  return (
    <>
      <dl className="usage-figures">
        <div>
          <dt>Uses</dt>
          <dd>{usage.count}</dd>
        </div>
        <div>
          <dt>Last used</dt>
          <dd>
            {usage.lastUsedAt !== undefined ? (
              <time dateTime={new Date(usage.lastUsedAt).toISOString()} title={absoluteTime(usage.lastUsedAt)}>
                {relativeTime(usage.lastUsedAt)}
              </time>
            ) : (
              <span className="muted">Unknown</span>
            )}
          </dd>
        </div>
        <div>
          <dt>Projects</dt>
          <dd>{usage.projects.length}</dd>
        </div>
      </dl>
      {usage.projects.length > 0 && (
        <table className="usage-table">
          <thead>
            <tr>
              <th scope="col">Project</th>
              <th scope="col">Uses</th>
              <th scope="col">Last used</th>
            </tr>
          </thead>
          <tbody>
            {usage.projects.map((project) => (
              <tr key={project.path}>
                <td>
                  <code title={project.path}>{project.name}</code>
                </td>
                <td>{project.count}</td>
                <td className="muted">
                  {project.lastUsedAt !== undefined && (
                    <span title={absoluteTime(project.lastUsedAt)}>{relativeTime(project.lastUsedAt)}</span>
                  )}
                </td>
              </tr>
            ))}
            {elsewhere > 0 && (
              <tr>
                <td className="muted">No project recorded</td>
                <td>{elsewhere}</td>
                <td />
              </tr>
            )}
          </tbody>
        </table>
      )}
      <p className="muted usage-footnote">
        Counted from {item.type === 'agent' ? 'agent mentions' : 'slash commands'} in your prompt history.{' '}
        <Link to="/usage">See all usage</Link>
      </p>
    </>
  );
}
